@pbi-1732
Feature: The factory backs up its data to the owner's OneDrive folder every day and keeps the newest 7 backups
  The factory's database and its blob storage each live in one Docker volume on one machine, and nothing copies them
  anywhere else. With this item the factory writes both into one backup a day, in a folder that OneDrive uploads, so a
  copy leaves the machine. The owner sets the folder on the Configuration page, and no backup runs until it's set.
  A good backup is one that was written whole. Only a good backup has a finished backup's name. The factory keeps the
  newest 7 good backups and deletes only files it wrote itself.
  Every time below is on a clock the test sets, so no scenario waits for real time to pass. "The backup folder" is a
  folder each test makes for itself, never a real OneDrive folder.
  Scenarios tagged @db need Postgres, which each test starts for itself, so cells and CI both run them.

  Rule: The backup folder is a setting on the Configuration page, with no default

    @ac-2 @db
    Scenario: A new factory has no backup folder set
      Given the factory runs locally for "octo"
      And "octo" is signed in to the dashboard
      And "octo" is an owner
      When "octo" opens the Configuration page
      Then the runtime settings list "backup folder" as "not set"

    @ac-1 @db
    Scenario: The owner sets the backup folder with a reason
      Given the factory runs locally for "octo"
      And "octo" is signed in to the dashboard
      And "octo" is an owner
      When "octo" changes backup folder to "/data/onedrive/factory-backups" on the Configuration page, giving the reason "Keep a copy off this machine."
      Then the runtime settings list "backup folder" with the value "/data/onedrive/factory-backups"
      And the factory logged one setting change event
      And that event says it was made by "octo"
      And that event gives the reason "Keep a copy off this machine."

    @ac-2 @db
    Scenario: The owner clears the backup folder
      Given the factory runs locally for "octo"
      And "octo" is signed in to the dashboard
      And "octo" is an owner
      And "octo" changes backup folder to "/data/onedrive/factory-backups" on the Configuration page, giving the reason "Keep a copy off this machine."
      When "octo" clears backup folder on the Configuration page, giving the reason "Moving to a new machine."
      Then the runtime settings list "backup folder" as "not set"

    # A path that isn't full would be read from wherever the worker runs, which is the checkout of a public repo.
    @ac-1 @db
    Scenario: A path that isn't a full path is turned down
      Given the factory runs locally for "octo"
      And "octo" is signed in to the dashboard
      And "octo" is an owner
      When "octo" changes backup folder to "onedrive/factory-backups" on the Configuration page, giving the reason "Keep a copy off this machine."
      Then the change is turned down with the message "Give the backup folder's full path."
      And the runtime settings list "backup folder" as "not set"

  Rule: With a folder set and no good backup in the last 24 hours, the factory writes one while work carries on

    @ac-1 @db
    Scenario: The first backup is written once a folder is set
      Given a factory that holds items, runs, events and stored transcripts, and has never made a backup
      And the factory's backup folder is set
      When the factory checks whether a backup is due
      Then the backup folder holds 1 finished backup
      And that backup holds both the factory's database and every file in its blob storage
      And the blob storage holds only the files it held before the backup

    @ac-1 @db
    Scenario: The next backup is written once the last good one is more than 24 hours old, and not before
      Given a factory with its backup folder set, whose one good backup finished at 03:00 on 2 March 2027
      When the factory checks whether a backup is due at 02:59 on 3 March 2027
      And the factory checks whether a backup is due at 03:01 on 3 March 2027
      Then the first of those checks wrote no backup
      And the second of those checks wrote a good backup
      And the backup folder holds 2 finished backups

    @ac-1 @db
    Scenario: A restart of the factory doesn't bring the next backup forward
      Given a factory with its backup folder set, whose one good backup finished at 03:00 on 2 March 2027
      When the factory restarts and checks whether a backup is due at 09:00 on 2 March 2027
      Then the backup folder holds 1 finished backup

    @ac-1 @db
    Scenario: A queued item is claimed while a backup is being written
      Given a factory with its backup folder set, which is partway through writing a backup
      And an item is queued and a slot is free
      When the scheduler takes a turn before that backup is complete
      Then the queued item is claimed while that backup is still incomplete
      And that backup goes on to finish as a good one

    @ac-1 @db
    Scenario: A cell that runs while a backup is written is not stopped
      Given a factory with its backup folder set, and a cell running an item's green stage
      When the factory writes a backup from start to finish
      Then the backup folder holds 1 finished backup
      And that cell is still running its green stage, and its claim never lapsed

  Rule: With no folder set, the factory writes no backup

    @ac-2 @db
    Scenario: Backups stop once the folder is cleared
      Given a factory with its backup folder set, whose one good backup finished at 03:00 on 2 March 2027
      And the factory's backup folder setting is then cleared
      When the factory checks whether a backup is due at 03:01 on 4 March 2027
      Then the folder that was set still holds that 1 finished backup and nothing else
      And the factory recorded no try at a backup after the folder was cleared

  Rule: The folder keeps the newest 7 good backups, and the factory deletes only files it wrote

    @ac-3 @db
    Scenario: Seven good backups are all kept
      Given a factory with its backup folder set
      When the factory has written 7 good backups, one a day
      Then the backup folder holds all 7 of those backups

    @ac-3 @db
    Scenario: The 8th good backup replaces the oldest
      Given a factory with its backup folder set
      When the factory has written 8 good backups, one a day
      Then the backup folder holds the newest 7 of those backups
      And the oldest of those backups is gone

    @ac-3 @db
    Scenario Outline: The owner's own file stays in the folder when it is <file>
      Given a factory with its backup folder set
      And the owner has put <file> in the backup folder
      When the factory has written 8 good backups, one a day
      Then the backup folder holds the newest 7 of those backups
      And the owner's file is still there, unchanged

      Examples:
        | file                                                                |
        | a photo                                                             |
        | a file named like a backup older than every one the factory wrote   |
        | a folder with files of its own                                      |

    @ac-3 @db
    Scenario: The owner's own copy of a backup stays after the backup itself is deleted
      Given a factory with its backup folder set, which has written 1 good backup
      And the owner has copied that backup to another name in the backup folder
      When the factory has written 7 more good backups, one a day
      Then the backup folder holds the newest 7 of the factory's 8 backups
      And the owner's copy is still there, unchanged

  Rule: A backup has a finished backup's name only once it is complete

    @ac-4 @db
    Scenario: A backup that is still being written has no finished backup's name
      Given a factory with its backup folder set, which is partway through writing a backup
      When someone looks in the backup folder before that backup is complete
      Then no file there has a finished backup's name
      And once that backup is complete, the folder holds 1 finished backup

  Rule: A failed backup costs no older one and is tried again within an hour

    @ac-4 @db
    Scenario Outline: A backup that fails because <cause> leaves the older ones alone
      Given a factory with its backup folder set, which has written 7 good backups, one a day
      When the next backup is due and fails because <cause>
      Then the factory recorded that the backup failed
      And the backup folder still holds all 7 of those backups, unchanged
      And no other file there has a finished backup's name

      Examples:
        | cause                                            |
        | the disk fills up partway through                |
        | the database can't be read to the end            |
        | the blob storage stops answering partway through |

    @ac-4 @db
    Scenario: A failed backup is tried again an hour later
      Given a factory with its backup folder set, whose backup failed at 03:00 on 2 March 2027
      And what made it fail has been put right
      When the factory checks whether a backup is due at 04:00 on 2 March 2027
      Then the backup folder holds 1 finished backup

    @ac-4 @db
    Scenario: A backup that keeps failing is tried again each hour
      Given a factory with its backup folder set, whose backup failed at 03:00 on 2 March 2027
      When the factory checks whether a backup is due at 04:00 and at 05:00 on 2 March 2027, and the backup fails each time
      Then the factory has recorded 3 failed backups

    @ac-4 @db
    Scenario: A backup folder that isn't there makes the backup fail
      Given a factory whose backup folder is set to a folder that doesn't exist
      When the factory checks whether a backup is due
      Then the factory recorded that the backup failed, with a reason that names the folder

    @ac-4 @db
    Scenario: A backup cut off when the factory stops is tried again after the restart
      Given a factory with its backup folder set, which stopped at 03:00 on 2 March 2027 partway through writing a backup
      When the factory starts again and checks whether a backup is due at 04:00 on 2 March 2027
      Then the backup folder holds 1 finished backup
      And the backup folder holds nothing left over from the one that was cut off

    @ac-4 @db
    Scenario: Work goes on after a failed backup
      Given a factory with its backup folder set, and an item queued with a slot free
      When a backup fails and the scheduler then takes a turn
      Then the factory recorded that the backup failed
      And the queued item is claimed

  Rule: A backup holds no sign-in session

    @ac-5 @db
    Scenario: The sessions of people who are signed in are left out of the backup
      Given a factory with its backup folder set, where two people are signed in to the dashboard
      When the factory writes a backup
      Then that backup holds the accounts of both people
      And that backup holds no sign-in session
      And both people are still signed in to the dashboard
