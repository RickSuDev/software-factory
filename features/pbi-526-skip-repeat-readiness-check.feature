@pbi-526
Feature: The factory skips a repeat readiness check when nothing it reads has changed since the item last passed
  The readiness check asks a judge whether an item meets the repo's Definition of Ready. Today an item that passed is
  judged again whenever it comes back to the check, such as after the owner approves its change to the factory's rules.
  The second check costs money and time, and tells nobody anything new.
  With this item, the factory remembers what it judged when an item passed: the item's title, body and acceptance
  criteria, and the Definition of Ready on main. While all of that is the same, the judge isn't asked again. The
  item goes on as its passing check left it, and the worker's log says why no check ran. The factory's other rules
  still apply, such as the wait for the owner's approval.
  "A readiness check was sent" means the judge was asked about the item. The board, the repo, the judge and the coding
  model are fakes, and the judge reports what each call cost, so the factory keeps a record of each check.

  Background:
    Given item "526" titled "Shorter leases" is an issue in the repo "acme/widgets"
    And the repo has a ".factory/dor.md" with these lines:
      | text                                                                           |
      | Every acceptance criterion can be tested                                       |
      | An item that changes the factory's own rules names the spec section it changes |

  Rule: An item that passed and hasn't changed since isn't checked again

    @ac-1
    Scenario: An unchanged item goes to Queued on the owner's approval with no second check
      Given item "526" passed its last readiness check and waits for the owner to approve its rule change
      When the owner approves item "526"'s rule change, with nothing else changed
      And the poller runs once
      Then no readiness check was sent for item "526" since the one it passed
      And the factory holds item "526" in state "Queued"

    @ac-1
    Scenario: An item whose blockers couldn't be read after it passed is queued on the next poll with no second check
      Given item "526" changes no factory rule
      And item "526" passed its last readiness check, but stayed Eligible because reading its blockers failed
      When reading item "526"'s blockers works again
      And the poller runs once
      Then no readiness check was sent for item "526" since the one it passed
      And the factory holds item "526" in state "Queued"

    @ac-1
    Scenario: A change to another policy file sends no second check, and the item still waits for the owner's approval
      Given item "526" passed its last readiness check and waits for the owner to approve its rule change
      When the repo's ".factory/risk.md" changes on main and its Definition of Ready doesn't
      And the poller runs once
      Then no readiness check was sent for item "526" since the one it passed
      And the factory holds item "526" in state "NotReady"
      And item "526" still waits for the owner to approve its rule change

  Rule: An earlier pass doesn't get an item past the factory's other rules

    @ac-1 @regression
    Scenario: An unchanged item isn't queued while the repo's config is invalid
      Given item "526" passed its last readiness check and waits for the owner to approve its rule change
      And the repo's ".factory/config.yml" on main has become invalid since
      When the owner approves item "526"'s rule change, with nothing else changed
      And the poller runs once
      Then the factory holds item "526" in state "NotReady"
      And item "526"'s newest readiness comment says the repo has no valid ".factory/config.yml"

    @ac-1 @regression
    Scenario: An unchanged item isn't queued when the rule it quotes no longer reads that way on main
      Given item "526" passed its last readiness check and waits for the owner to approve its rule change
      And the rule item "526" quotes as its Before has been reworded on main since
      When the owner approves item "526"'s rule change, with nothing else changed
      And the poller runs once
      Then the factory holds item "526" in state "NotReady"
      And item "526"'s newest readiness comment names the spec section whose Before is off

    @ac-1 @regression
    Scenario: An item that passed but is too big for one Sprint is still asked for the split it is owed
      Given item "526" changes no factory rule
      And item "526" passed its last readiness check, but the judge found it too big for one Sprint and the coding model gave no answer when asked for a split
      When the coding model can answer again
      And the poller runs once
      Then the coding model was asked again for a split of item "526"
      And item "526" has a comment proposing that split

  Rule: The worker's log says which item's check was skipped and why

    @ac-2
    Scenario: A skipped check is logged once, with the item and the reason
      Given item "526" passed its last readiness check and waits for the owner to approve its rule change
      When the owner approves item "526"'s rule change, with nothing else changed
      And the poller runs once
      Then the worker's log has exactly one entry saying a readiness check was skipped
      And that entry names item "526"
      And that entry says nothing changed since the item's last passing check

  Rule: An edit to the item after it passed gets it a new check

    @ac-3 @regression
    Scenario Outline: An item whose <part> was edited after it passed is checked again
      Given item "526" passed its last readiness check and waits for the owner to approve its rule change
      When a person edits item "526"'s <part> and leaves its rule change as it was
      And the poller runs once
      Then exactly one readiness check was sent for item "526" since the one it passed
      And the worker's log has no entry saying a readiness check was skipped

      Examples:
        | part                |
        | title               |
        | body                |
        | acceptance criteria |

  Rule: A change to the Definition of Ready on main gets the item a new check

    @ac-4 @regression
    Scenario: An item that passed is checked again once the repo's Definition of Ready gains a line
      Given item "526" passed its last readiness check and waits for the owner to approve its rule change
      When the repo's Definition of Ready on main gains the line "The item names who asked for it"
      And the poller runs once
      Then exactly one readiness check was sent for item "526" since the one it passed
      And that check read the line "The item names who asked for it"

    @ac-4 @regression
    Scenario: An item in a repo that uses the factory's default is checked again once that default gains a line
      Given the repo has no Definition of Ready of its own, so the factory's default applies
      And item "526" passed its last readiness check and waits for the owner to approve its rule change
      When the factory's default Definition of Ready on main gains the line "The item names who asked for it"
      And the poller runs once
      Then exactly one readiness check was sent for item "526" since the one it passed
      And that check read the line "The item names who asked for it"

  Rule: A check that failed or didn't finish never causes a skip

    @ac-5 @regression
    Scenario: An unchanged item whose last check failed is checked again
      Given item "526" failed its last readiness check
      When the repo's ".factory/risk.md" changes on main and its Definition of Ready doesn't
      And the poller runs once
      Then exactly one readiness check was sent for item "526" since the one it failed

    @ac-5 @regression
    Scenario: An unchanged item whose last check didn't finish is checked again
      Given item "526"'s last readiness check stopped on a usage limit before the judge answered
      When the judge can answer again
      And the poller runs once
      Then exactly one readiness check was sent for item "526" since the one that didn't finish

    @ac-5 @regression
    Scenario: An item that passed and then failed is checked again, even when everything reads as it did when it passed
      Given item "526" passed a readiness check and waited for the owner to approve its rule change
      And the repo's Definition of Ready on main then gained a line, and item "526" failed its last readiness check on it
      When the repo's Definition of Ready on main goes back to how it read when item "526" passed
      And the poller runs once
      Then exactly one readiness check was sent for item "526" since the one it failed

  Rule: An item with no passing check to compare with is checked

    @ac-6 @regression
    Scenario: An item that was never checked is checked
      Given item "526" changes no factory rule
      And item "526" has no readiness check on record
      When the poller runs once
      Then exactly one readiness check was sent for item "526"
      And the worker's log has no entry saying a readiness check was skipped

    @ac-6 @regression
    Scenario: An item whose only pass is from before the factory kept what it judged is checked again
      Given item "526" waits for the owner to approve its rule change, and its passing check's record doesn't say what was judged
      When the owner approves item "526"'s rule change, with nothing else changed
      And the poller runs once
      Then exactly one readiness check was sent for item "526" since the one it passed

  Rule: When the factory can't tell whether the item changed, it checks the item

    @ac-7 @regression
    Scenario: An unchanged item is checked again when working out whether it changed fails
      Given item "526" passed its last readiness check and waits for the owner to approve its rule change
      And working out whether item "526" changed since then fails
      When the owner approves item "526"'s rule change, with nothing else changed
      And the poller runs once
      Then exactly one readiness check was sent for item "526" since the one it passed
      And the factory holds item "526" in state "Queued"
      And the worker's log has no entry saying a readiness check was skipped
