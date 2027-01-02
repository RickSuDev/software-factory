@pbi-1732
Feature: One command restores a named backup into an empty factory
  After the disk or a data volume is lost, the owner restores a backup by name with one command. It fills an empty
  database and empty blob storage with what the factory held when the backup was taken. It refuses to write over a
  factory that already holds items or stored files, and a restore that stops changes nothing.
  Sign-in sessions aren't in a backup, so everyone signs in again. Keycloak's own data and the secrets that Aspire
  holds aren't in it either, and the runbook says what to set again on a new machine.
  Scenarios tagged @db need Postgres, which each test starts for itself, so cells and CI both run them.

  Rule: A restore gives back what the factory held when the backup was taken

    # A new install's database isn't blank: its first start adds the tables, the board and the owner's account.
    @ac-6 @db
    Scenario Outline: A backup is restored into <database> and empty blob storage
      Given a good backup of a factory that held items, runs, stage runs, events and stored transcripts
      And <database> and empty blob storage
      When the owner runs the restore command with that backup's name
      Then the restore command succeeds
      And the restored factory holds the same items, runs, stage runs and events as when the backup was taken
      And the restored blob storage holds the same files, byte for byte, as when the backup was taken

      Examples:
        | database                                      |
        | a database with no tables                     |
        | a newly installed database that holds no item |

    @ac-6 @db
    Scenario: The rest of the factory's records come back too
      Given a good backup of a factory that held people with roles, changed settings, answered questions and Retro results
      And a newly installed database that holds no item and empty blob storage
      When the owner runs the restore command with that backup's name
      Then the restored factory holds the same people, settings, questions and Retro results as when the backup was taken

    @ac-6 @db
    Scenario: The backup that is named is the one restored
      Given a factory made a good backup, then finished one more item, then made a second good backup
      And a database with no tables and empty blob storage
      When the owner runs the restore command with the first backup's name
      Then the restored factory holds what the factory held when the first backup was taken
      And the restored factory doesn't show that item as finished

    @ac-6 @db
    Scenario: A backup taken while an item was moving is restored with its records in agreement
      Given a factory that was partway through writing a backup when an item was claimed and its first stage run stored a transcript
      And that backup then finished as a good one
      And a database with no tables and empty blob storage
      When the owner runs the restore command with that backup's name
      Then every restored item is in the state that its newest restored event moved it to
      And every transcript that a restored stage run points to is in the restored blob storage

    @ac-6 @db
    Scenario: The factory works on from the restored data
      Given a good backup of a factory that held a queued item
      And that backup was restored into a database with no tables and empty blob storage
      When the factory starts on the restored data and the scheduler takes a turn
      Then the queued item is claimed on the restored data
      And its claim is recorded as a new event after every restored one

  Rule: Everyone signs in again after a restore

    @ac-5 @db
    Scenario: A person who was signed in when the backup was taken has to sign in again
      Given a good backup of a factory where "vera", an operator, was signed in to the dashboard
      And that backup was restored into a database with no tables and empty blob storage
      When "vera" opens the restored factory's dashboard with the session she had
      Then she is asked to sign in
      And once she has signed in, she is still an operator

  Rule: A restore that can't be done stops with an error and changes nothing

    @ac-7 @db
    Scenario: A database that holds items is never written over
      Given a good backup of a factory that held items, runs, stage runs, events and stored transcripts
      And a second factory whose database holds 1 item of its own, with empty blob storage
      When the owner runs the restore command with that backup's name against the second factory
      Then the restore command stops with an error that says the database already holds items
      And the second factory's database and blob storage are unchanged

    @ac-7 @db
    Scenario: Blob storage that holds files is never written over
      Given a good backup of a factory that held items, runs, stage runs, events and stored transcripts
      And a second factory whose database holds no item, with 1 file in its blob storage
      When the owner runs the restore command with that backup's name against the second factory
      Then the restore command stops with an error that says the blob storage already holds files
      And the second factory's database and blob storage are unchanged

    @ac-7 @db
    Scenario Outline: A restore from <backup> stops with an error
      Given a backup folder that holds 1 good backup
      And a newly installed database that holds no item and empty blob storage
      When the owner runs the restore command with the name of <backup>
      Then the restore command stops with an error that says <error>
      And the newly installed database and its blob storage are unchanged

      Examples:
        | backup                                | error                        |
        | a backup that isn't in the folder     | there is no such backup      |
        | a backup whose file was cut short     | the backup isn't whole       |

  Rule: The runbook says how to restore, and what a backup doesn't hold

    Scenario: The runbook says what to set again on a new machine
      When someone reads the runbook's section on restoring a backup
      Then it gives the restore command
      And it says that Keycloak's own data and the secrets Aspire holds aren't in a backup
      And it lists every secret that the AppHost asks for as one to set again on a new machine
      And it says that the factory can't tell whether OneDrive has uploaded a backup
