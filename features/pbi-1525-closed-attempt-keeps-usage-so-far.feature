@pbi-1525
Feature: An attempt the factory closes keeps the tokens and cost its cell last reported
  A cell reports an attempt's tokens and cost only when the attempt ends. When an item is withdrawn, the factory closes
  the attempt itself and the cell loses its lease, so the cell can't report what the attempt used. The attempt is then
  recorded with 0 tokens and $0.00, and the run's cost is understated. A lease that ran out and a second board read in a
  row that left the item out lose the usage the same way.
  With this item, the cell reports the attempt's usage so far while the attempt runs. When the factory closes the
  attempt as stopped, it records the usage last reported. When none was reported, the attempt's message says so.
  An attempt whose cell reports its end records that report's final figures, as today.
  "Usage so far" is the tokens in, the tokens out and the cost across all of the attempt's agent calls. It is kept apart
  from the attempt's recorded tokens and cost, which stay 0 while the attempt runs.
  Scenarios tagged @db need Postgres, which each test starts for itself, so cells and CI both run them. The board, the
  repo host, the agents and the cells are fakes, and time passes on a fake clock.

  Rule: An attempt closed because its item was withdrawn records the usage its cell last reported

    @ac-1 @db
    Scenario: A withdrawn item's merge attempt keeps its tokens, its cost and its message
      Given the factory holds an item in state "InProgress", running in cell "cell-a" with a live lease
      And the item's run has merge attempt 2 started and not yet reported
      And the cell last reported merge attempt 2's usage so far as 120000 tokens in, 8000 tokens out and a cost of $1.50
      When a person closes the item on the board
      And the poller runs once
      Then merge attempt 2 records 120000 tokens in, 8000 tokens out and a cost of $1.50
      And merge's attempt 2 is recorded as stopped
      And merge's attempt 2 has a message saying the item was withdrawn while the attempt ran
      And merge attempt 2's message doesn't say that no usage was reported

    @ac-1 @db
    Scenario: Only the last of several usage reports is recorded, not their sum
      Given the factory holds an item in state "InProgress", running in cell "cell-a" with a live lease
      And the item's run has merge attempt 2 started and not yet reported
      And the cell reported merge attempt 2's usage so far as 50000 tokens in, 3000 tokens out and a cost of $0.60
      And the cell last reported merge attempt 2's usage so far as 120000 tokens in, 8000 tokens out and a cost of $1.50
      When a person closes the item on the board
      And the poller runs once
      Then merge attempt 2 records 120000 tokens in, 8000 tokens out and a cost of $1.50

    @ac-1 @db
    Scenario: Each started attempt records its own usage
      Given the factory holds an item in state "InProgress", running in cell "cell-a" with a live lease
      And the item's run has address attempt 1 started and never reported, by a cell that died
      And the cell that died last reported address attempt 1's usage so far as 30000 tokens in, 2000 tokens out and a cost of $0.40
      And the item's run has pr-review attempt 1 started and not yet reported
      And the cell last reported pr-review attempt 1's usage so far as 120000 tokens in, 8000 tokens out and a cost of $1.50
      When a person closes the item on the board
      And the poller runs once
      Then address attempt 1 records 30000 tokens in, 2000 tokens out and a cost of $0.40
      And pr-review attempt 1 records 120000 tokens in, 8000 tokens out and a cost of $1.50

  Rule: The run's cost includes the usage recorded when the factory closes an attempt

    @ac-2 @db
    Scenario: A withdrawn item's run costs its earlier attempts plus the one that was running
      Given the factory holds an item in state "InProgress", running in cell "cell-a" with a live lease
      And the item's run has earlier attempts that cost $2.00 in all
      And the item's run has merge attempt 2 started and not yet reported
      And the cell last reported merge attempt 2's usage so far as 120000 tokens in, 8000 tokens out and a cost of $1.50
      When a person closes the item on the board
      And the poller runs once
      Then the cost of the item's run is $3.50

  Rule: An attempt closed because its cell's lease ran out records the usage its cell last reported

    @ac-3 @db
    Scenario: A dead cell's attempt keeps the usage it last reported when its lease runs out
      Given the factory holds an item in state "InProgress", running in cell "cell-a" with a live lease
      And the item's run has green attempt 1 started and not yet reported
      And the cell last reported green attempt 1's usage so far as 120000 tokens in, 8000 tokens out and a cost of $1.50
      When the cell's lease runs out and the factory closes its attempt
      Then green attempt 1 records 120000 tokens in, 8000 tokens out and a cost of $1.50
      And green attempt 1's message says the cell's lease ran out
      And the cost of the item's run is $1.50

  Rule: An attempt closed because a second board read in a row left its item out records the usage its cell last reported

    @ac-4 @db
    Scenario: An attempt keeps the usage it last reported when its item is taken off the board
      Given the factory holds an item in state "InProgress", running in cell "cell-a" with a live lease
      And the item's run has green attempt 1 started and not yet reported
      And the cell last reported green attempt 1's usage so far as 120000 tokens in, 8000 tokens out and a cost of $1.50
      When two board reads in a row leave the item out while its issue stays open
      Then green attempt 1 records 120000 tokens in, 8000 tokens out and a cost of $1.50
      And green attempt 1's message says the item was taken off the board while the attempt ran
      And the cost of the item's run is $1.50

  Rule: Every other close of a started attempt as its item leaves InProgress records the usage last reported too

    @db
    Scenario Outline: The attempt keeps its usage when the item leaves InProgress because <way out>
      Given the factory holds an item in state "InProgress", running in cell "cell-a" with a live lease
      And the item's run has an open PR
      And the item, as it last passed readiness, has a rules section the owner approved
      And the item's run has pr-review attempt 2 started and not yet reported
      And the cell last reported pr-review attempt 2's usage so far as 120000 tokens in, 8000 tokens out and a cost of $1.50
      When the item leaves "InProgress" because <way out>
      Then pr-review attempt 2 records 120000 tokens in, 8000 tokens out and a cost of $1.50

      Examples:
        | way out                         |
        | its acceptance criteria changed |
        | its rules section was edited    |
        | an operator stopped its run     |
        | its PR merged                   |

  Rule: The usage so far covers an agent call still in progress, at the model's API rates

    @ac-5
    Scenario: A call in progress is reported with its tokens and a cost worked out from them
      Given the model's API rates are $10 per million tokens in and $50 per million tokens out
      And an attempt's only agent call has streamed messages that used 100000 tokens in and 4000 tokens out, and has sent no result message
      When the cell reports the attempt's usage so far
      Then the report gives 100000 tokens in, 4000 tokens out and a cost of $1.20

    @ac-5
    Scenario: Tokens read from and written to the cache are charged at their own rates
      Given the model's API rates are $10 per million tokens in and $50 per million tokens out
      And the model's API rates are $1 per million tokens read from the cache and $12.50 per million tokens written to it
      And an attempt's only agent call has sent no result message, and its streamed messages used:
        | tokens                 | count |
        | in, not from the cache | 20000 |
        | read from the cache    | 80000 |
        | written to the cache   | 20000 |
        | out                    | 8000  |
      When the cell reports the attempt's usage so far
      Then the report gives 120000 tokens in, 8000 tokens out and a cost of $0.93

    @ac-5
    Scenario: A reply that arrives as several messages is counted once
      Given the model's API rates are $10 per million tokens in and $50 per million tokens out
      And an attempt's only agent call has streamed one reply as 3 messages, each giving the reply's usage of 40000 tokens in and 1000 tokens out, and has sent no result message
      When the cell reports the attempt's usage so far
      Then the report gives 40000 tokens in, 1000 tokens out and a cost of $0.45

    @ac-5
    Scenario: Every model the factory's stages run on has API rates
      When the API rates of each model named in the factory's SOP are looked up
      Then each of those models has a rate above zero for tokens in, tokens out, tokens read from the cache and tokens written to it

  Rule: The usage so far is the sum of all the attempt's agent calls

    @ac-6
    Scenario: A finished call and a call in progress are added together
      Given the model's API rates are $10 per million tokens in and $50 per million tokens out
      And an attempt's first agent call finished with a result message giving 50000 tokens in, 2000 tokens out and a cost of $0.75
      And its second agent call has streamed messages that used 100000 tokens in and 4000 tokens out, and has sent no result message
      When the cell reports the attempt's usage so far
      Then the report gives 150000 tokens in, 6000 tokens out and a cost of $1.95

    @ac-6
    Scenario: Once a call finishes, its result's figures replace the ones worked out while it ran
      Given the model's API rates are $10 per million tokens in and $50 per million tokens out
      And an attempt's only agent call has streamed messages that used 100000 tokens in and 4000 tokens out, and has sent no result message
      And the cell has reported the attempt's usage so far
      When the call finishes with a result message giving 110000 tokens in, 4500 tokens out and a cost of $1.10, and the attempt goes on
      And the cell reports the attempt's usage so far
      Then the report gives 110000 tokens in, 4500 tokens out and a cost of $1.10

    @ac-6
    Scenario: A call cut off before its result message still counts once the next call is running
      Given the model's API rates are $10 per million tokens in and $50 per million tokens out
      And an attempt's first agent call streamed messages that used 40000 tokens in and 1000 tokens out, and was cut off before its result message
      And its second agent call has streamed messages that used 100000 tokens in and 4000 tokens out, and has sent no result message
      When the cell reports the attempt's usage so far
      Then the report gives 140000 tokens in, 5000 tokens out and a cost of $1.65

    Scenario: A usage report that fails doesn't stop the attempt, and the next one gives everything used so far
      Given the model's API rates are $10 per million tokens in and $50 per million tokens out
      And an attempt's only agent call has streamed messages that used 40000 tokens in and 1000 tokens out, and has sent no result message
      And the cell API failed the cell's first report of the attempt's usage so far
      When the call streams more messages that use 60000 tokens in and 3000 tokens out
      And the cell reports the attempt's usage so far
      Then the report gives 100000 tokens in, 4000 tokens out and a cost of $1.20
      And the attempt's agent call is still running

  Rule: While the attempt runs, its recorded tokens and cost stay 0

    @ac-7 @db
    Scenario: The usage so far is held apart from a running attempt's recorded tokens and cost
      Given the factory holds an item in state "InProgress", running in cell "cell-a" with a live lease
      And the item's run has earlier attempts that cost $2.00 in all
      And the item's run has green attempt 1 started and not yet reported
      When the cell reports green attempt 1's usage so far as 120000 tokens in, 8000 tokens out and a cost of $1.50
      Then the factory holds 120000 tokens in, 8000 tokens out and a cost of $1.50 as green attempt 1's usage so far
      And green attempt 1 records 0 tokens in, 0 tokens out and a cost of $0.00
      And the cost of the item's run is $2.00

  Rule: An attempt whose cell reports its end records exactly the final figures

    @ac-8 @db
    Scenario Outline: The final figures of an attempt reported <status> replace its usage so far
      Given the factory holds an item in state "InProgress", running in cell "cell-a" with a live lease
      And the item's run has earlier attempts that cost $2.00 in all
      And the item's run has green attempt 1 started and not yet reported
      When the cell reports green attempt 1's usage so far as 50000 tokens in, 3000 tokens out and a cost of $0.60
      And the cell reports green attempt 1's usage so far as 120000 tokens in, 8000 tokens out and a cost of $1.50
      Then the factory holds 120000 tokens in, 8000 tokens out and a cost of $1.50 as green attempt 1's usage so far
      When the cell reports green attempt 1 as <status> with final usage of 130000 tokens in, 9000 tokens out and a cost of $1.70
      Then green attempt 1 records 130000 tokens in, 9000 tokens out and a cost of $1.70
      And the cost of the item's run is $3.70

      Examples:
        | status  |
        | passed  |
        | failed  |
        | stopped |

    @ac-8 @db
    Scenario: Final figures lower than the usage so far are still the ones recorded
      Given the factory holds an item in state "InProgress", running in cell "cell-a" with a live lease
      And the item's run has green attempt 1 started and not yet reported
      When the cell reports green attempt 1's usage so far as 120000 tokens in, 8000 tokens out and a cost of $1.50
      Then the factory holds 120000 tokens in, 8000 tokens out and a cost of $1.50 as green attempt 1's usage so far
      When the cell reports green attempt 1 as passed with final usage of 110000 tokens in, 7500 tokens out and a cost of $1.40
      Then green attempt 1 records 110000 tokens in, 7500 tokens out and a cost of $1.40
      And the cost of the item's run is $1.40

    @ac-8 @db
    Scenario: An attempt that ended keeps its final figures when its item is withdrawn during the next attempt
      Given the factory holds an item in state "InProgress", running in cell "cell-a" with a live lease
      And the item's run has green attempt 1 started and not yet reported
      And the cell reported green attempt 1's usage so far as 120000 tokens in, 8000 tokens out and a cost of $1.50
      And the cell reported green attempt 1 as failed with final usage of 130000 tokens in, 9000 tokens out and a cost of $1.70
      And the item's run has green attempt 2 started and not yet reported
      And the cell last reported green attempt 2's usage so far as 20000 tokens in, 1000 tokens out and a cost of $0.30
      When a person closes the item on the board
      And the poller runs once
      Then green attempt 2 records 20000 tokens in, 1000 tokens out and a cost of $0.30
      And green attempt 1 records 130000 tokens in, 9000 tokens out and a cost of $1.70
      And the cost of the item's run is $2.00

  Rule: An attempt closed before any usage was reported says so in its message

    @ac-9 @db
    Scenario: A withdrawn item's attempt with no usage reported records 0 tokens and says why
      Given the factory holds an item in state "InProgress", running in cell "cell-a" with a live lease
      And the item's run has merge attempt 2 started and not yet reported
      And the cell has reported no usage for merge attempt 2
      When a person closes the item on the board
      And the poller runs once
      Then merge attempt 2's message says no usage was reported before it was stopped
      And merge attempt 2's message says the item was withdrawn while the attempt ran
      And merge attempt 2 records 0 tokens in, 0 tokens out and a cost of $0.00

    @ac-9 @db
    Scenario: An earlier attempt's usage isn't taken for that of an attempt with none reported
      Given the factory holds an item in state "InProgress", running in cell "cell-a" with a live lease
      And the item's run has green attempt 1 started and not yet reported
      And the cell reported green attempt 1's usage so far as 120000 tokens in, 8000 tokens out and a cost of $1.50
      And the cell reported green attempt 1 as failed with final usage of 130000 tokens in, 9000 tokens out and a cost of $1.70
      And the item's run has green attempt 2 started and not yet reported
      And the cell has reported no usage for green attempt 2
      When a person closes the item on the board
      And the poller runs once
      Then green attempt 2's message says no usage was reported before it was stopped
      And green attempt 2 records 0 tokens in, 0 tokens out and a cost of $0.00

    @db
    Scenario: A dead cell's attempt with no usage reported says so beside how the cell exited
      Given the factory holds an item in state "InProgress", running in cell "cell-a" with a live lease
      And the item's run has green attempt 1 started and not yet reported
      And the cell has reported no usage for green attempt 1
      And the cell printed "boom" and exited with code 1
      When the cell's lease runs out and the factory closes its attempt
      Then green attempt 1's message says no usage was reported before it was stopped
      And green attempt 1's message says the cell's lease ran out
      And green attempt 1's message gives exit code 1 and holds "boom"
      And green attempt 1 records 0 tokens in, 0 tokens out and a cost of $0.00

    @db
    Scenario: An attempt with no usage reported says so when its item is taken off the board
      Given the factory holds an item in state "InProgress", running in cell "cell-a" with a live lease
      And the item's run has green attempt 1 started and not yet reported
      And the cell has reported no usage for green attempt 1
      When two board reads in a row leave the item out while its issue stays open
      Then green attempt 1's message says no usage was reported before it was stopped
      And green attempt 1's message says the item was taken off the board while the attempt ran
      And green attempt 1 records 0 tokens in, 0 tokens out and a cost of $0.00

    # Floor and the next claim both tell a message the factory wrote from one an agent sent, or a stop at a boundary.
    @db
    Scenario: A withdrawn attempt that says no usage was reported is still treated as one the factory closed
      Given the factory holds an item in state "InProgress", running in cell "cell-a" with a live lease
      And the item's run has pr-review attempt 1 started and not yet reported
      And the cell has reported no usage for pr-review attempt 1
      When a person closes the item on the board
      And the poller runs once
      Then pr-review attempt 1's message says no usage was reported before it was stopped
      When the item is reopened, re-queued and claimed again at pr-review
      Then the new claim starts pr-review afresh instead of resuming attempt 1
      And Floor doesn't show pr-review attempt 1's message as the item's last agent message

  Rule: A cell that lost its lease can't change the usage recorded

    @ac-10 @db
    Scenario: A usage report sent after the withdrawal is refused and changes nothing
      Given the factory holds an item in state "InProgress", running in cell "cell-a" with a live lease
      And the item's run has merge attempt 2 started and not yet reported
      And the cell last reported merge attempt 2's usage so far as 120000 tokens in, 8000 tokens out and a cost of $1.50
      And a person closed the item on the board, and the factory closed merge attempt 2
      When the cell that lost the lease reports merge attempt 2's usage so far as 150000 tokens in, 9000 tokens out and a cost of $1.90
      Then the cell API refuses the report with a 409
      And merge attempt 2 records 120000 tokens in, 8000 tokens out and a cost of $1.50
      And the cost of the item's run is $1.50

    @ac-10 @db
    Scenario: A first usage report sent after the withdrawal is refused, and the attempt still says none was reported
      Given the factory holds an item in state "InProgress", running in cell "cell-a" with a live lease
      And the item's run has merge attempt 2 started and not yet reported
      And the cell has reported no usage for merge attempt 2
      And a person closed the item on the board, and the factory closed merge attempt 2
      When the cell that lost the lease reports merge attempt 2's usage so far as 150000 tokens in, 9000 tokens out and a cost of $1.90
      Then the cell API refuses the report with a 409
      And merge attempt 2 records 0 tokens in, 0 tokens out and a cost of $0.00
      And merge attempt 2's message says no usage was reported before it was stopped

  Rule: The worker says at startup that an attempt the factory closes keeps the usage its cell last reported

    @ac-11
    Scenario: One of the worker's start lines says so and ends with this item's number
      When the worker starts
      Then exactly one line it prints as it starts says that an attempt the factory closes keeps the usage its cell last reported
      And that line ends with "(#1525)"
