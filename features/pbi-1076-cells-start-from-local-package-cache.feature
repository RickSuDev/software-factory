@pbi-1076
Feature: Cells start from a local copy of the repo's package cache
  Today a cell's fresh clone has no packages, so `commands.setup` (for this repo `npm ci`) downloads every
  package file from the registry. On a slow connection that can hold a cell for half an hour before its first
  stage. With this item a repo can set `commands.setup_cache`, naming the folder its package manager keeps its
  cache in. The worker keeps one filled cache per repo on a volume it mounts read-only into each cell, and a
  starting cell copies that cache into the named folder before `commands.setup` runs, so the install reads
  package files from the copy rather than the registry.
  Nothing in a cell can change the shared cache: the volume is read-only, and the cell works on its own copy.
  When the cache is empty or the copy fails, the cell says so in its log and runs `commands.setup` as it does
  today. When the cache is empty, or a lockfile changes on `main`, the worker fills the cache from `main` at its
  next poll, without holding any cell. It runs `commands.setup` for a fill in a container of its own, limited
  like a cell, and that container is the only one that can write to the cache. A refill that fails leaves the
  old cache whole, is logged with its reason, and is tried again at the next poll. A repo that doesn't set `commands.setup_cache` gets no cache mount and starts as today.

  Rule: A cell of a repo that sets commands.setup_cache starts with the cache in place before setup runs

    @ac-1
    Scenario: The cache folder holds the cache when setup starts
      Given a repo whose config sets "commands.setup_cache" to the folder ".npm-cache"
      And the worker's cache for that repo is filled with the package files for "left-pad" and "chalk"
      When a cell for that repo starts
      Then when "commands.setup" began, the cell's ".npm-cache" folder held the package files for "left-pad" and "chalk"

    @ac-1
    Scenario: The copy finishes before setup runs
      Given a repo whose config sets "commands.setup_cache" to the folder ".npm-cache"
      And the worker's cache for that repo is filled
      When a cell for that repo starts
      Then the cell's log shows the cache copied into ".npm-cache"
      And the copy finished before "commands.setup" began

  Rule: An install from a cache that matches the lockfile downloads no package file

    @ac-2
    Scenario: npm ci installs from the cache alone
      Given a repo whose config sets "commands.setup_cache" and whose "commands.setup" is "npm ci"
      And the worker's cache for that repo holds every package file "package-lock.json" names
      And the cell reaches the registry through a recorder that counts package file downloads
      When a cell for that repo starts and "npm ci" runs in it
      Then "npm ci" succeeds
      And the registry served no package file to the cell

    @ac-2
    Scenario: A package the cache lacks is the only one downloaded
      Given a repo whose config sets "commands.setup_cache" and whose "commands.setup" is "npm ci"
      And the worker's cache for that repo holds every package file "package-lock.json" names except "chalk"
      And the cell reaches the registry through a recorder that counts package file downloads
      When a cell for that repo starts and "npm ci" runs in it
      Then "npm ci" succeeds
      And the registry served the cell the package file for "chalk" and no other

  Rule: Nothing in a cell can change the shared cache

    @ac-3
    Scenario: Adding a file to the cache volume fails
      Given a running cell of a repo whose config sets "commands.setup_cache", started from a filled cache
      When a process in the cell writes a new file onto the cache volume
      Then the write fails
      And the cache volume has no such file

    @ac-3
    Scenario: Changing or deleting a file on the cache volume fails
      Given a running cell of a repo whose config sets "commands.setup_cache", started from a filled cache
      When a process in the cell overwrites one cached package file and deletes another on the cache volume
      Then both writes fail
      And both package files on the cache volume are as the worker filled them

    @ac-3
    Scenario: The next cell gets the cache unchanged after a cell tried to change it
      Given a running cell of a repo whose config sets "commands.setup_cache", started from a filled cache
      And a process in that cell tried to add, change and delete files on the cache volume
      When the next cell for that repo starts
      Then the next cell's cache folder holds exactly the files the worker filled the cache with

    @ac-3
    Scenario: What a cell writes into its own copy stays in that cell
      Given a running cell of a repo whose config sets "commands.setup_cache" to the folder ".npm-cache"
      And a process in that cell wrote the file "stray.tgz" into its ".npm-cache" folder
      When the next cell for that repo starts
      Then the next cell's ".npm-cache" folder has no file "stray.tgz"

  Rule: A cell that can't start from the cache says so and runs setup as today

    @ac-4
    Scenario: An empty cache is logged and setup runs as today
      Given a repo whose config sets "commands.setup_cache" to the folder ".npm-cache"
      And the worker's cache for that repo is empty
      When a cell for that repo starts
      Then the cell's log says the cache is empty, so setup runs without it
      And "commands.setup" runs
      And the cell goes on to its first stage

    @ac-4
    Scenario: A failed copy is logged with its reason and setup runs as today
      Given a repo whose config sets "commands.setup_cache" to the folder ".npm-cache"
      And the worker's cache for that repo is filled
      And copying the cache into the cell fails with "No space left on device"
      When a cell for that repo starts
      Then the cell's log says the cache copy failed with "No space left on device", so setup runs without it
      And "commands.setup" runs
      And the cell goes on to its first stage

    @ac-4
    Scenario: A failed copy doesn't stop the cell
      Given a repo whose config sets "commands.setup_cache" to the folder ".npm-cache"
      And the worker's cache for that repo is filled
      And copying the cache into the cell fails
      When a cell for that repo starts
      Then the cell is not blocked
      And the cell's log names the cache copy as the step that failed

  Rule: The worker refills the cache from main when a lockfile changes there, and no cell waits for it

    @ac-5
    Scenario: A lockfile change on main refills the cache at the next poll
      Given a repo whose config sets "commands.setup_cache", with a cache filled from "main" at commit "aaa111"
      And "main" moves to commit "bbb222", which changes "package-lock.json"
      When the worker next polls
      Then the worker refills that repo's cache from "main" at commit "bbb222"
      And the refilled cache holds the package files "package-lock.json" names at commit "bbb222"

    @ac-5
    Scenario: A cell that starts while the cache refills doesn't wait for it
      Given a repo whose config sets "commands.setup_cache", with a cache filled from "main" at commit "aaa111"
      And "main" moves to commit "bbb222", which changes "package-lock.json"
      And the worker's next poll has begun refilling the cache and the refill hasn't finished
      When a cell for that repo starts
      Then the cell runs "commands.setup" before the refill finishes

    @ac-5
    Scenario: A change on main that leaves every lockfile alone refills nothing
      Given a repo whose config sets "commands.setup_cache", with a cache filled from "main" at commit "aaa111"
      And "main" moves to commit "bbb222", which changes only "README.md"
      When the worker next polls
      Then the worker doesn't refill that repo's cache

    @ac-5
    Scenario: A lockfile change on a branch other than main refills nothing
      Given a repo whose config sets "commands.setup_cache", with a cache filled from "main" at commit "aaa111"
      And branch "factory/pbi-9-r1" gets a commit that changes "package-lock.json"
      And "main" stays at commit "aaa111"
      When the worker next polls
      Then the worker doesn't refill that repo's cache

  Rule: The worker fills an empty cache from the newest commit on main, and no cell waits for it

    @ac-5
    Scenario: The first fill of an empty cache happens at the next poll without holding a cell
      Given a repo whose config sets "commands.setup_cache" to the folder ".npm-cache"
      And the worker's cache for that repo is empty
      And the newest commit on "main" is "ccc333"
      And no lockfile has changed on "main" since the worker last polled
      When the worker next polls
      And a cell for that repo starts while that fill hasn't finished
      Then the worker fills that repo's cache from "main" at commit "ccc333"
      And the filled cache holds the package files "package-lock.json" names at commit "ccc333"
      And the cell runs "commands.setup" before the fill finishes

  Rule: The worker fills the cache only in a container of its own, limited like a cell

    @ac-5
    Scenario: A fill runs setup in its own container with a cell's limits, and only that container can write to the cache
      Given a repo whose config sets "commands.setup_cache", with a cache filled from "main" at commit "aaa111"
      And a cell for that repo is running
      And "main" moves to commit "bbb222", which changes "package-lock.json"
      When the worker next polls and refills the cache
      Then "commands.setup" for the refill runs in a container of its own, not as a process on the worker's host
      And that container has the same CPU, memory and network limits as a cell
      And that container is the only one that mounts the cache volume for writing
      And the running cell mounts the cache volume read-only

  Rule: A refill that fails leaves the old cache whole, is logged with its reason, and is tried again

    @ac-5
    Scenario: A refill that can't reach the registry keeps the old cache and tries again at the next poll
      Given a repo whose config sets "commands.setup_cache", with a cache filled from "main" at commit "aaa111"
      And "main" moves to commit "bbb222", which changes "package-lock.json"
      And the registry can't be reached
      When the worker next polls and the refill fails
      Then the cache still holds exactly the package files it was filled with at commit "aaa111"
      And a cell for that repo that starts next copies that cache into its cache folder before "commands.setup" runs
      And the worker's log says the refill failed and gives the reason that the registry couldn't be reached
      And at the poll after that, the worker tries the refill from "main" at commit "bbb222" again

  Rule: A repo with no commands.setup_cache starts as today

    @ac-6 @regression
    Scenario: A cell of a repo with no setup cache has no cache mount
      Given a repo whose config doesn't set "commands.setup_cache"
      When a cell for that repo starts
      Then the cell has no cache mount
      And "commands.setup" runs in the cell's fresh clone
      And the cell goes on to its first stage

    @ac-6 @regression
    Scenario: Another repo's filled cache doesn't reach a repo with no setup cache
      Given a repo whose config doesn't set "commands.setup_cache"
      And the worker holds a filled cache for a different repo
      When a cell for the first repo starts
      Then the cell has no cache mount
      And the cell's clone holds no file from the other repo's cache
