@pbi-1623
Feature: Not ready items on hold leave the Floor's "Waiting on you", so the list shows only what the owner can act on
  Today "Waiting on you" lists every Not ready item, even one an operator has put on hold, so rows nobody means to act
  on hide the ones that need the owner. With this item, a Not ready item on hold leaves the list. Floor shows an on-hold
  line in its place, which counts the Not ready items on hold and links to each one's Run detail. Releasing the hold
  puts the item back in the list. An item on hold that waits on anything else, such as a sign-off, stays in the list,
  and the on-hold line never counts it. With no Not ready item on hold, Floor shows no on-hold line.
  Every scenario needs Postgres, which each test starts for itself, so cells and CI both run them. The board, GitHub,
  the cells and the clock are fakes. No item is on hold unless a scenario says so. A release pressed in the web app
  takes effect at the scheduler's next tick.

  Background:
    Given the control plane is running with a fake board
    And an operator "octo" is signed in

  Rule: A Not ready item on hold isn't in "Waiting on you", and the on-hold line counts it and links to it

    @ac-1
    Scenario: The only Not ready item is on hold, so nothing waits on the owner
      Given item 45 "Do the thing" is NotReady, having failed "Has acceptance criteria"
      And item "45" is on Hold
      When the operator opens Floor
      Then Floor shows a list headed "Waiting on you" that says nothing waits on you
      And Floor's on-hold line counts 1 Not ready item
      And Floor's on-hold line links to item 45, and to no other item

    @ac-1
    Scenario: With several Not ready items on hold, the line counts them all and links to each
      Given item 45 is NotReady, having failed "Has acceptance criteria"
      And item 46 is NotReady, having failed "Fits one Sprint"
      And item 47 is NotReady, having failed "Names the user it's for"
      And item "45" is on Hold
      And item "46" is on Hold
      And item "47" is on Hold
      When the operator opens Floor
      Then "Waiting on you" doesn't list items 45, 46 or 47
      And Floor's on-hold line counts 3 Not ready items
      And Floor's on-hold line links to items 45, 46 and 47, and to no other item

  Rule: A Not ready item that isn't on hold stays in "Waiting on you" with the readiness lines it failed

    @ac-2 @regression
    Scenario: A Not ready item shows every readiness line it failed, as today
      Given item 45 "Do the thing" is NotReady, having failed "Has acceptance criteria" and "Names the user it's for"
      When the operator opens Floor
      Then "Waiting on you" lists item 45 "Do the thing"
      And item 45's row in "Waiting on you" shows the failed readiness lines "Has acceptance criteria" and "Names the user it's for"

    @ac-2
    Scenario: Holding one Not ready item leaves another in the list, and the line counts only the held one
      Given item 45 is NotReady, having failed "Has acceptance criteria"
      And item 46 is NotReady, having failed "Fits one Sprint" and "Names the user it's for"
      And item "45" is on Hold
      When the operator opens Floor
      Then "Waiting on you" lists item 46, and no other item
      And item 46's row in "Waiting on you" shows the failed readiness lines "Fits one Sprint" and "Names the user it's for"
      And Floor's on-hold line counts 1 Not ready item
      And Floor's on-hold line links to item 45, and to no other item

  Rule: A Not ready item whose hold is released goes back to "Waiting on you", and the on-hold line stops counting it

    @ac-3
    Scenario: Releasing one of two held items puts it back in the list, and the line counts only the other
      Given item 45 is NotReady, having failed "Has acceptance criteria"
      And item 46 is NotReady, having failed "Fits one Sprint"
      And item "45" is on Hold
      And item "46" is on Hold
      When the operator opens Floor
      Then "Waiting on you" doesn't list items 45 or 46
      And Floor's on-hold line counts 2 Not ready items
      When the operator releases the hold on item "45"
      And the scheduler ticks once
      And the operator opens Floor
      Then "Waiting on you" lists item 45, and no other item
      And item 45's row in "Waiting on you" shows the failed readiness line "Has acceptance criteria"
      And Floor's on-hold line counts 1 Not ready item
      And Floor's on-hold line links to item 46, and to no other item

  Rule: An item on hold that waits on anything but readiness stays in "Waiting on you", and the on-hold line doesn't count it

    @ac-4
    Scenario: An item on hold that waits on a sign-off stays in the list while a held Not ready item leaves it
      Given item 41 is in SignOff, waiting on the owner's sign-off
      And item 45 is NotReady, having failed "Has acceptance criteria"
      And item "41" is on Hold
      And item "45" is on Hold
      When the operator opens Floor
      Then "Waiting on you" lists item 41, and no other item
      And item 41's row in "Waiting on you" says it waits on the owner's sign-off
      And Floor's on-hold line counts 1 Not ready item
      And Floor's on-hold line links to item 45, and to no other item

    @ac-4
    Scenario: Items on hold that wait on an answer or a review stay in the list too
      Given item 42 is in NeedsInput, waiting on a question
      And item 43 is InReview with PR 77 open
      And item 45 is NotReady, having failed "Has acceptance criteria"
      And item "42" is on Hold
      And item "43" is on Hold
      And item "45" is on Hold
      When the operator opens Floor
      Then "Waiting on you" lists items 42 and 43, and no others
      And Floor's on-hold line counts 1 Not ready item
      And Floor's on-hold line links to item 45, and to no other item

  Rule: With no Not ready item on hold, Floor shows no on-hold line

    @ac-5
    Scenario: The line goes once the last held Not ready item is released
      Given item 45 is NotReady, having failed "Has acceptance criteria"
      And item "45" is on Hold
      When the operator opens Floor
      Then Floor's on-hold line counts 1 Not ready item
      When the operator releases the hold on item "45"
      And the scheduler ticks once
      And the operator opens Floor
      Then Floor shows no on-hold line

    @ac-5
    Scenario: Items of other kinds still on hold don't keep the line on Floor
      Given item 41 is in SignOff, waiting on the owner's sign-off
      And item 61 is Queued
      And item 45 is NotReady, having failed "Has acceptance criteria"
      And item "41" is on Hold
      And item "61" is on Hold
      And item "45" is on Hold
      When the operator opens Floor
      Then Floor's on-hold line counts 1 Not ready item
      When the operator releases the hold on item "45"
      And the scheduler ticks once
      And the operator opens Floor
      Then Floor shows no on-hold line
