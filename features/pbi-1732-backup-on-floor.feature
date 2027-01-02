@pbi-1732
Feature: The Floor shows the last good backup and warns when backups need attention
  The owner should learn from the Floor that backups have stopped, not on the day the disk is lost. So the Floor shows
  when the last good backup finished and its size. It warns when that was more than 2 days ago, or when the last try
  failed, with the reason. With no backup folder set it says that backups are off.
  The factory can't tell whether OneDrive has uploaded a file, so the Floor reports only that the backup was written.
  Every time below is UTC, on a clock the test sets, and the Floor is read in UTC.
  Scenarios tagged @db need Postgres, which each test starts for itself, so cells and CI both run them.

  Rule: With no backup folder set, the Floor says that backups are off

    @ac-2 @db
    Scenario: The Floor of a new factory says backups are off
      Given a factory with no backup folder set, which has never made a backup
      When the factory checks whether a backup is due, and someone then opens the Floor
      Then the Floor says that backups are off
      And the factory has written no backup anywhere

    @ac-2 @db
    Scenario: The Floor says backups are off after the folder is cleared, with no warning about the last try
      Given a factory with its backup folder set, whose last try at a backup failed
      And the factory's backup folder setting is then cleared
      When someone opens the Floor to see the backups
      Then the Floor says that backups are off
      And the Floor shows no backup warning

  Rule: The Floor shows the time and size of the last good backup

    @ac-8 @db
    Scenario: The Floor shows the last good backup's time and size
      Given a factory with its backup folder set, whose good backups finished at 03:00 on 1 March 2027 and at 03:10 on 2 March 2027
      When someone opens the Floor at 09:00 on 2 March 2027 to see the backups
      Then the Floor shows that the last good backup finished at 03:10 on 2 March 2027
      And the Floor shows that backup's size, as large as its file in the backup folder
      And the Floor shows no backup warning

    @ac-8 @db
    Scenario: The Floor says there is no backup yet when a folder was just set
      Given a factory with its backup folder set, which has not tried a backup yet
      When someone opens the Floor to see the backups
      Then the Floor says that no backup has been made yet
      And the Floor doesn't say that backups are off

  Rule: The Floor warns when the last good backup is more than 2 days old

    @ac-8 @db
    Scenario: The warning comes once the last good backup is more than 2 days old
      Given a factory with its backup folder set, whose one good backup finished at 03:00 on 2 March 2027
      And no backup has been tried since
      When someone opens the Floor at 02:59 on 4 March 2027 and again at 03:01 on 4 March 2027 to see the backups
      Then the Floor showed no backup warning the first time
      And the Floor warned the second time that the last good backup is more than 2 days old
      And the Floor showed both times that the last good backup finished at 03:00 on 2 March 2027

  Rule: The Floor warns when the last try failed, with the reason

    @ac-8 @db
    Scenario: A failed try is shown with its reason beside the last good backup
      Given a factory with its backup folder set, whose one good backup finished at 03:00 on 2 March 2027
      And the next backup failed at 03:05 on 3 March 2027 because the disk was full
      When someone opens the Floor at 03:10 on 3 March 2027 to see the backups
      Then the Floor warns that the last backup failed, and gives the full disk as the reason
      And the Floor shows that the last good backup finished at 03:00 on 2 March 2027
      And the Floor shows that backup's size, as large as its file in the backup folder

    @ac-8 @db
    Scenario: The very first try fails
      Given a factory with its backup folder set, which has never made a good backup
      And its first backup failed because the disk was full
      When someone opens the Floor to see the backups
      Then the Floor warns that the last backup failed, and gives the full disk as the reason
      And the Floor says that no backup has been made yet

    @ac-8 @db
    Scenario: The warning goes once a later try succeeds
      Given a factory with its backup folder set, whose backup failed at 03:00 on 2 March 2027
      And a later try wrote a good backup that finished at 04:00 on 2 March 2027
      When someone opens the Floor at 04:05 on 2 March 2027 to see the backups
      Then the Floor shows that the last good backup finished at 04:00 on 2 March 2027
      And the Floor shows no backup warning
