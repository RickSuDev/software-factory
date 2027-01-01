# Changes the parameters the local AppHost declares (aspire-apphost/apphost.mts) in that checkout's Aspire user
# secrets. A missing parameter needs no script, because the Aspire dashboard asks for it on `aspire run` (issue #207).
# Aspire keys user secrets by checkout path, so each checkout or worktree has its own.
# Usage: pwsh scripts/set-local-secrets.ps1 [-AppHost <checkout path>] [-Remove <parameter name>]
# -Remove asks nothing. It takes that one parameter out, declared or not, and leaves every other key as it is. Aspire
# CLI 17's own delete command changes a file the AppHost doesn't read (issue #1588).
# Secret values are typed hidden. Enter alone keeps the current value.
# Values go straight into secrets.json, never onto a command line, where other processes could read them.
# A secrets path inside the checkout is refused before anything is asked or written.
param([string]$AppHost = (Split-Path $PSScriptRoot -Parent), [string]$Remove)
$ErrorActionPreference = 'Stop'

$src = Get-Content (Join-Path $AppHost 'aspire-apphost/apphost.mts') -Raw
# Secrets are the ones declared through apphost.mts's secret() helper. @() keeps a single match a list.
$secret = @([regex]::Matches($src, "secret\('([\w-]+)'\)") | ForEach-Object { $_.Groups[1].Value })
$plain = @([regex]::Matches($src, "addParameter\('([\w-]+)'") | ForEach-Object { $_.Groups[1].Value })
if (-not ($secret + $plain)) { throw "no parameters found in $AppHost/aspire-apphost/apphost.mts" }

$out = aspire secret path --apphost $AppHost --non-interactive --nologo
if ($LASTEXITCODE) { throw "aspire secret path failed for $AppHost" }
$answer = "$($out | Select-Object -Last 1)".Trim()
if (-not [IO.Path]::IsPathRooted($answer)) { throw "aspire secret path gave '$answer', not an absolute path" }

# Refuse any path inside the checkout, so a changed CLI output can't send the tokens into the working tree.
# GetFullPath on both sides, because on Windows it expands a short path (OCTO~1) and Resolve-Path doesn't.
$root = [IO.Path]::GetFullPath((Resolve-Path -LiteralPath $AppHost).ProviderPath).TrimEnd('\', '/') + [IO.Path]::DirectorySeparatorChar
function Test-InCheckout([string]$path) {
  ([IO.Path]::GetFullPath($path) + [IO.Path]::DirectorySeparatorChar).StartsWith($root, [StringComparison]::OrdinalIgnoreCase)
}
if (Test-InCheckout $answer) { throw "aspire secret path gave '$answer', which is inside the checkout $AppHost" }

# Earlier Aspire CLIs answer with the user secrets file itself. CLI 17 answers
# <profile>/.aspire/secrets/aspire-<hash>/Development.json, but the AppHost still reads its parameters from the .NET
# user secrets file of that same aspire-<hash> id, so that file is the one changed, and nothing goes to the CLI's path.
if ((Split-Path $answer -Leaf) -eq 'secrets.json') {
  $file = $answer
} elseif ($answer -match '[\\/]\.aspire[\\/]secrets[\\/](aspire-[0-9A-Za-z]+)[\\/][^\\/]+\.json$') {
  # Where .NET keeps user secrets: %APPDATA%\Microsoft\UserSecrets on Windows, ~/.microsoft/usersecrets elsewhere.
  if ($env:APPDATA) { $base = [IO.Path]::Combine($env:APPDATA, 'Microsoft', 'UserSecrets') }
  else { $base = [IO.Path]::Combine($HOME, '.microsoft', 'usersecrets') }
  $file = [IO.Path]::Combine($base, $Matches[1], 'secrets.json')
} else {
  throw "aspire secret path gave '$answer', neither a secrets.json path nor CLI 17's .aspire/secrets/aspire-<hash>/<name>.json"
}
if (Test-InCheckout $file) { throw "the secrets file '$file' is inside the checkout $AppHost" }

# Written to a temporary file beside the real one, read back, then swapped in, so a write that stops partway leaves the
# secrets as they were. The read-back is needed because a short write can pass without an error.
function Save-Secrets([string]$text) {
  # A link stays a link: the file it points to is the one replaced.
  $link = if (Test-Path -LiteralPath $file) { [IO.File]::ResolveLinkTarget($file, $true) }
  # GetFullPath expands a short Windows path (OCTO~1), which Remove-Item can't open, so the cleanup below works there too.
  $target = [IO.Path]::GetFullPath($(if ($link) { $link.FullName } else { $file }))
  $exists = Test-Path -LiteralPath $target
  $tmp = "$target.$([guid]::NewGuid().ToString('N')).tmp"
  $whole = $false
  try {
    # The copy gives the temporary file the original's mode before any new text goes in.
    if ($exists) { [IO.File]::Copy($target, $tmp) }
    [IO.File]::WriteAllText($tmp, $text)
    if ([IO.File]::ReadAllText($tmp) -cne $text) { throw "the write to '$tmp' came up short, so '$file' is unchanged" }
    $whole = $true
    # Replace keeps the original's access list on Windows, but needs a file to replace.
    if ($exists) { [IO.File]::Replace($tmp, $target, [NullString]::Value) } else { [IO.File]::Move($tmp, $target) }
  } finally {
    # On Windows a failed Replace can take the original away, which leaves the temporary file as the only copy.
    if ($whole -and $exists -and -not (Test-Path -LiteralPath $target)) {
      Write-Host "'$target' is gone. Rename '$tmp' to it to get the secrets back."
    } elseif (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Force }
  }
}

if ($PSBoundParameters.ContainsKey('Remove')) {
  if ($Remove -notmatch '^[\w-]+$') { throw "'$Remove' is not a parameter name, such as claude-api-key" }
  "Secrets file: $file"
  $text = if (Test-Path $file) { Get-Content $file -Raw }
  # JsonNode, because ConvertFrom-Json turns date-like strings into dates and could write another tool's value back changed.
  $json = [Text.Json.JsonDocumentOptions]@{ CommentHandling = 'Skip'; AllowTrailingCommas = $true }
  $held = if ("$text".Trim()) { , [Text.Json.Nodes.JsonNode]::Parse($text, $null, $json) }
  # .NET configuration reads "Parameters:<name>" and <name> inside a "Parameters" object as one key, in any case (-eq
  # ignores it), so both forms go. @() copies the entries, since removing one ends an enumeration.
  $removed = $false
  foreach ($entry in @(if ($held) { $held.GetEnumerator() })) {
    if ($entry.Key -eq "Parameters:$Remove") {
      $removed = $held.Remove($entry.Key) -or $removed
    } elseif ($entry.Key -eq 'Parameters' -and $entry.Value -is [Text.Json.Nodes.JsonObject]) {
      foreach ($inner in @($entry.Value.GetEnumerator())) {
        if ($inner.Key -eq $Remove) { $removed = $entry.Value.Remove($inner.Key) -or $removed }
      }
    }
  }
  if (-not $removed) { "${Remove}: not set"; return }
  $format = [Text.Json.JsonSerializerOptions]@{ WriteIndented = $true; Encoder = [Text.Encodings.Web.JavaScriptEncoder]::UnsafeRelaxedJsonEscaping }
  Save-Secrets ($held.ToJsonString($format) + [Environment]::NewLine)
  "${Remove}: removed"
  return
}

$store = if (Test-Path $file) { Get-Content $file -Raw | ConvertFrom-Json -AsHashtable } else { @{} }
if (-not $store) { $store = @{} }

"Secrets file: $file"
$changed = $false
foreach ($name in $secret + $plain) {
  $key = "Parameters:$name"
  $state = if ($store.ContainsKey($key)) { 'set' } else { 'missing' }
  if ($secret -contains $name) {
    # NetworkCredential, because ConvertFrom-SecureString throws on the empty input that Enter gives.
    $value = [Net.NetworkCredential]::new('', (Read-Host "$name ($state), hidden" -AsSecureString)).Password
  } else {
    $value = Read-Host "$name ($state)"
  }
  if ($value) { $store[$key] = $value; $changed = $true; "  saved" } else { "  kept" }
}

# Written only when a value changed, so a run that asks nothing never rewrites the live token file.
if ($changed) {
  New-Item -ItemType Directory -Force (Split-Path $file) | Out-Null
  # -Depth 100, because the default depth of 2 flattens other tools' nested entries to a type name.
  Save-Secrets (($store | ConvertTo-Json -Depth 100) + [Environment]::NewLine)
}
