@pbi-1588
Feature: The README's steps to stop using a Claude credential remove it from the file the factory reads
  The factory runs on a Claude subscription token, an API key or both. The README tells the owner how to stop using
  either one. Today it gives `aspire secret delete`, but Aspire CLI 17 deletes from a file of its own,
  `<profile>\.aspire\secrets\aspire-<hash>\Development.json`. The AppHost reads its parameters from
  `<appdata>\Microsoft\UserSecrets\aspire-<hash>\secrets.json`, so the credential stays in use.
  With this item, the README's steps remove the credential from that secrets.json and leave the rest of the file alone.

  In these scenarios "the AppHost's secrets file" is that secrets.json, in an app data folder the test makes. The
  checkout is a stand-in, whose AppHost declares the same parameters as the real one. "aspire" is a stand-in for CLI 17:
  it answers `aspire secret path` with the Development.json path, deletes only from that file, and records the arguments
  of every call.
  Following the README's steps means running, in order, the commands this repo's README.md gives for that credential,
  and typing whatever it says to type. It stops before the step that starts the factory again.
  Nothing here touches the real Aspire CLI, user secrets or checkout, and every value is a placeholder.

  Background:
    Given a stand-in checkout with Aspire CLI 17
    And the AppHost's secrets file holds these keys:
      | key                                | value              |
      | Parameters:claude-oauth-token      | oauth-placeholder  |
      | Parameters:claude-api-key          | apikey-placeholder |
      | Parameters:claude-token-created-at | 2026-12-01         |
      | Parameters:github-project-token    | gh-placeholder     |
      | Parameters:cell-secret             | cell-placeholder   |
      | Parameters:dev-login               | octo-owner         |
      | ConnectionStrings:cache            | localhost:6379     |

  Rule: Following the README's steps removes that credential from the AppHost's secrets file and keeps every other key

    @ac-1
    Scenario Outline: The credential is removed, and the other keys keep their values
      When the owner follows the README's steps to stop using "<credential>"
      Then the AppHost's secrets file no longer holds "Parameters:<credential>"
      And every other key in the AppHost's secrets file is as it was before

      Examples:
        | credential         |
        | claude-oauth-token |
        | claude-api-key     |

    @ac-1
    Scenario Outline: Entries nested several levels deep are kept whole
      Given the AppHost's secrets file also holds the value "nested-value" nested 5 levels deep under "OtherTool"
      When the owner follows the README's steps to stop using "<credential>"
      Then the AppHost's secrets file no longer holds "Parameters:<credential>"
      And every other key in the AppHost's secrets file is as it was before

      Examples:
        | credential         |
        | claude-oauth-token |
        | claude-api-key     |

    @ac-1
    Scenario Outline: Following the steps again, once the credential is gone, changes nothing more
      When the owner follows the README's steps to stop using "<credential>"
      And the owner follows the README's steps to stop using "<credential>" again
      Then the AppHost's secrets file no longer holds "Parameters:<credential>"
      And every other key in the AppHost's secrets file is as it was before

      Examples:
        | credential         |
        | claude-oauth-token |
        | claude-api-key     |

  Rule: Removing a credential shows no secret's value, on screen or on a command line

    @ac-2
    Scenario Outline: No secret's value is printed while the credential is removed
      When the owner follows the README's steps to stop using "<credential>"
      Then the AppHost's secrets file no longer holds "Parameters:<credential>"
      And nothing the steps printed holds any of these values:
        | oauth-placeholder  |
        | apikey-placeholder |
        | gh-placeholder     |
        | cell-placeholder   |

      Examples:
        | credential         |
        | claude-oauth-token |
        | claude-api-key     |

    @ac-2
    Scenario Outline: No secret's value is put on a command line while the credential is removed
      When the owner follows the README's steps to stop using "<credential>"
      Then the AppHost's secrets file no longer holds "Parameters:<credential>"
      And no command the owner ran, and no call to the stand-in aspire, holds any of these values:
        | oauth-placeholder  |
        | apikey-placeholder |
        | gh-placeholder     |
        | cell-placeholder   |

      Examples:
        | credential         |
        | claude-oauth-token |
        | claude-api-key     |

  Rule: The README doesn't send the owner to a command that leaves the parameter in place

    @ac-3
    Scenario: The README names no aspire secret delete command for any of the AppHost's parameters
      When the owner looks through the whole README for "aspire secret delete" commands
      Then the README names none for an AppHost parameter, whether the AppHost still declares it or, like "github-app-key", no longer does
