@pbi-1621
Feature: The watch-floor restart withdraws its own request after an hour
  The watch-floor skill's restart script (`watch-floor.mjs --restart`) posts Prepare restart, and from then on the
  factory starts nothing until every running cell has ended its claim. Today one long stage can hold that up for hours:
  the script gives up after 120 minutes and leaves Prepare restart on, so the factory stays idle.
  With this item, the script withdraws the Prepare restart it posted when a cell still runs an hour later. It restarts
  nothing, and says which items held it, that the factory stays on its older code, and when to try again. A Prepare
  restart that was already in force when the script started may be the owner's, so the script never withdraws it.
  These scenarios run the script to its end against a scratch git repo, a stand-in for Aspire that restarts nothing
  real, and a fake Floor that records what is posted to it. As on the real Floor, Resume lifts Prepare restart, Drain
  and Pause alike. The script's waits run on a fake clock, and every time below is read on that clock, counted from
  when the script posted Prepare restart or found it in force. "aaa111" is the commit the services run, and "bbb222"
  the commit the restart is for. An item "held" the restart when its cell still ran as the script withdrew it.

  Background:
    Given the factory runs commit "aaa111" and its Floor asks for a restart onto commit "bbb222"

  # ---------------------------------------------------------------------------------------------------------------
  # AC-1: a cell still runs an hour after the script posted Prepare restart
  # ---------------------------------------------------------------------------------------------------------------

  Rule: The script withdraws the Prepare restart it posted when a cell still runs an hour later

    @ac-1
    Scenario Outline: A stage that runs for <minutes> minutes holds the restart, and the script withdraws it after an hour
      Given no Prepare restart is in force when the restart script starts
      And the cell of item "#1379" runs for <minutes> more minutes
      When the restart script runs to its end
      Then the restart script withdrew its Prepare restart, no sooner than 60 minutes after posting it
      And Prepare restart is no longer in force on the fake Floor
      And the restart script restarted no service
      And the restart script names item "#1379" as holding the restart
      And the restart script says the factory stays on commit "aaa111"

      Examples:
        | minutes |
        | 70      |
        | 250     |

    @ac-1
    Scenario: The Floor gives no answer when the hour is up, and the script withdraws once it answers again
      Given no Prepare restart is in force when the restart script starts
      And the cell of item "#1379" runs for 250 more minutes
      And the fake Floor gives no answer from minute 55 to minute 65
      When the restart script runs to its end
      Then the restart script withdrew its Prepare restart, no sooner than 65 minutes after posting it
      And the restart script restarted no service
      And the restart script names item "#1379" as holding the restart

    @ac-1
    Scenario: The factory refuses the withdrawal, and the script says Prepare restart is still on
      Given no Prepare restart is in force when the restart script starts
      And the cell of item "#1379" runs for 250 more minutes
      And the factory refuses every request to withdraw Prepare restart
      When the restart script runs to its end
      Then the restart script asked the factory to withdraw Prepare restart
      And the restart script's last line says the withdrawal failed and Prepare restart is still on
      And the restart script restarted no service

    @ac-1 @regression
    Scenario: The owner sets Drain while the script waits, and the script never lifts it
      Given no Prepare restart is in force when the restart script starts
      And the cell of item "#1379" runs for 250 more minutes
      And the owner sets Drain at minute 30
      When the restart script runs to its end
      Then the owner's Drain was never lifted
      And the restart script restarted no service

  # ---------------------------------------------------------------------------------------------------------------
  # AC-2: Prepare restart was already in force when the script started
  # ---------------------------------------------------------------------------------------------------------------

  Rule: The script never withdraws a Prepare restart that was already in force when it started

    @ac-2 @regression
    Scenario: A cell outlasts the script's whole wait, and the Prepare restart it found stays on
      Given Prepare restart is already in force when the restart script starts
      And the cell of item "#1379" runs for 250 more minutes
      When the restart script runs to its end
      Then the restart script never asked the factory to withdraw Prepare restart
      And Prepare restart is still in force on the fake Floor
      And the restart script restarted no service

    @ac-2 @regression
    Scenario: The last cell ends after 90 minutes, and the restart the script found in force goes ahead
      Given Prepare restart is already in force when the restart script starts
      And the cell of item "#1379" runs for 90 more minutes
      When the restart script runs to its end
      Then the restart script never asked the factory to withdraw Prepare restart
      And the restart script restarted the services onto commit "bbb222"

  # ---------------------------------------------------------------------------------------------------------------
  # AC-3: the last cell ends within the hour, as today
  # ---------------------------------------------------------------------------------------------------------------

  Rule: A restart whose last cell ends within the hour goes ahead, as today

    @ac-3 @regression
    Scenario Outline: The last cell ends after <minutes> minutes, and the restart goes ahead
      Given no Prepare restart is in force when the restart script starts
      And the cell of item "#1379" runs for <minutes> more minutes
      And the cell of item "#1637" runs for 5 more minutes
      When the restart script runs to its end
      Then the restart script never asked the factory to withdraw Prepare restart
      And the restart script restarted the services onto commit "bbb222"
      And the restart script's last line says the factory runs commit "bbb222"

      Examples:
        | minutes |
        | 10      |
        | 58      |

  # ---------------------------------------------------------------------------------------------------------------
  # AC-4: the last line after a withdrawal
  # ---------------------------------------------------------------------------------------------------------------

  Rule: After a withdrawal, the script's last line names each item that held it and says when to try again

    @ac-4
    Scenario: One item held the restart, and the last line names it and says when to run the restart again
      Given no Prepare restart is in force when the restart script starts
      And the cell of item "#1379" runs for 250 more minutes
      When the restart script runs to its end
      Then the restart script's last line names item "#1379"
      And the restart script's last line says to run "--restart" again once the items it names have left their stage

    @ac-4
    Scenario: Two items held the restart, and the last line names both but not one whose cell ended in time
      Given no Prepare restart is in force when the restart script starts
      And the cell of item "#1379" runs for 250 more minutes
      And the cell of item "#1637" runs for 90 more minutes
      And the cell of item "#392" runs for 20 more minutes
      When the restart script runs to its end
      Then the restart script's last line names item "#1379"
      And the restart script's last line names item "#1637"
      And the restart script's last line doesn't name item "#392"
      And the restart script's last line says to run "--restart" again once the items it names have left their stage
