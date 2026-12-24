@pbi-1083
Feature: Each line the worker prints at startup has its own file, so two items that add one no longer conflict and wait on CI again
  As the worker starts, it prints a set of lines, each the live evidence for a rare event. Today every one
  of them is a print call in the worker's start-up code, one after the other. Two items that each add a
  line edit the same few lines of that code, so the second to merge hits a git conflict, is sent back,
  and waits on CI again.
  With this item, each startup line lives in its own file in the folder `src/worker/start-lines/`. The
  worker prints the line of every file it finds there. Adding a line means adding a file, with no edit to
  the worker's start-up code or to an existing test. A file that gives no line, or fails as it gives it,
  is logged by name with the reason, and the worker prints the rest and goes on starting. The startup
  lines' unit test fails when two files give the same text, naming both.
  The scenarios start the worker against a fake board, a fake repo host and a captured output, and read
  what it printed and logged. The branch scenarios run real git in a scratch copy of the repo. No
  scenario runs the whole unit suite: where one needs a unit test, only the startup lines' test file
  runs, against a folder that holds the scenario's files.

  Rule: The worker prints today's startup lines after the change, with the same text, each once

    @ac-1 @regression
    Scenario: Every line the worker printed at startup before the change is printed once, word for word
      Given the startup lines the worker printed before this change, recorded word for word
      When the worker starts
      Then it prints each recorded line with the same text
      And it prints each recorded line exactly once

    @ac-1
    Scenario: Each of today's startup lines comes from its own file in the startup lines folder
      Given the startup lines the worker printed before this change, recorded word for word
      When the files in "src/worker/start-lines/" are read
      Then each recorded line is given by exactly one file there
      And no file there gives more than one line

    @ac-1
    Scenario: The worker's start-up code prints no startup line of its own
      When the worker's start-up code in "src/worker/main.ts" is read
      Then it names none of the startup lines one by one
      And it prints the startup lines only by reading the startup lines folder

  Rule: Two branches that each add a startup line merge without a git conflict

    @ac-2
    Scenario: The second branch to merge takes main with no conflict
      Given a branch "add-line-a" off main that adds a startup line "Line A is live."
      And a branch "add-line-b" off the same main that adds a startup line "Line B is live."
      When "add-line-a" merges into main
      And "add-line-b" then merges main
      Then git reports no conflict
      And the worker on "add-line-b" prints "Line A is live." and "Line B is live." as it starts

    @ac-2
    Scenario: Three branches that each add a startup line all merge in turn with no conflict
      Given branches "add-line-a", "add-line-b" and "add-line-c" off the same main, each adding its own startup line
      When "add-line-a" merges into main
      And "add-line-b" merges main and then merges into main
      And "add-line-c" then merges main
      Then git reports no conflict at any step
      And the worker on "add-line-c" prints all three new lines as it starts

  Rule: A new file in the startup lines folder is printed as the worker starts, with no other change

    @ac-3
    Scenario: A file added to the folder has its line printed
      Given a new file "src/worker/start-lines/example-new-line.ts" that gives the line "Example evidence is live."
      When the worker starts
      Then it prints "Example evidence is live." once
      And it still prints every recorded startup line once

    @ac-3
    Scenario: Adding a startup line changes neither the worker's start-up code nor an existing test
      Given a branch off main that adds a startup line by adding one file to "src/worker/start-lines/"
      When the branch's changes against main are listed
      Then the only file changed is the new file in "src/worker/start-lines/"
      And "src/worker/main.ts" is unchanged
      And no existing test file is changed
      And the startup lines' unit test passes on the branch

    @ac-3
    Scenario: A file removed from the folder is no longer printed
      Given the file that gives the line "Example evidence is live." is in "src/worker/start-lines/"
      When that file is removed
      And the worker starts
      Then it doesn't print "Example evidence is live."
      And it still prints every other startup line once

  Rule: A startup line file that gives no line, or fails as it gives one, is logged by name with the reason, and the worker goes on starting

    @ac-4
    Scenario: A file that exports no line is logged by name and the rest are printed
      Given a file "src/worker/start-lines/no-line.ts" in the folder that exports no line
      When the worker starts
      Then it logs that "no-line.ts" gave no startup line, with the reason
      And it prints every recorded startup line once
      And the worker goes on starting

    @ac-4
    Scenario: A file whose function throws is logged by name with the error and the rest are printed
      Given a file "src/worker/start-lines/broken.ts" in the folder whose function throws "line text not ready"
      When the worker starts
      Then it logs "broken.ts" with the reason "line text not ready"
      And it prints every recorded startup line once
      And the worker goes on starting

    @ac-4
    Scenario: A file that gives empty text is logged by name and the rest are printed
      Given a file "src/worker/start-lines/empty.ts" in the folder that gives an empty line
      When the worker starts
      Then it logs that "empty.ts" gave no startup line, with the reason
      And it prints no blank line for it
      And it prints every recorded startup line once
      And the worker goes on starting

    @ac-4
    Scenario: Two faulty files are each logged and the worker still starts
      Given a file "src/worker/start-lines/no-line.ts" in the folder that exports no line
      And a file "src/worker/start-lines/broken.ts" in the folder whose function throws "line text not ready"
      When the worker starts
      Then it logs "no-line.ts" with its reason
      And it logs "broken.ts" with the reason "line text not ready"
      And it prints every recorded startup line once
      And the worker goes on starting

  Rule: The startup lines' unit test fails when two startup line files give the same text, naming both files

    @ac-5
    Scenario: Two files with the same text fail the startup lines' unit test, naming both
      Given a startup lines folder holding a file "first.ts" that gives the line "Duplicate evidence is live."
      And the folder holds a file "second.ts" that gives the line "Duplicate evidence is live."
      When the startup lines' unit test runs against that folder
      Then it fails
      And the failure names "first.ts" and "second.ts"

    @ac-5
    Scenario: A file that copies an existing line's text fails the startup lines' unit test, naming it and the original
      Given a startup lines folder holding a copy of an existing startup line file
      And the folder holds a new file "copy.ts" that gives the same text as that existing file
      When the startup lines' unit test runs against that folder
      Then it fails
      And the failure names "copy.ts" and the existing file

    @ac-5
    Scenario: Files with different text pass the duplicate check
      Given a startup lines folder holding a file "first.ts" that gives the line "First evidence is live."
      And the folder holds a file "second.ts" that gives the line "Second evidence is live."
      When the startup lines' unit test runs against that folder
      Then the duplicate startup line check passes
