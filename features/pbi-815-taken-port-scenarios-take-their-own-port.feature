@pbi-815
Feature: The taken-port scenarios of #466, #418 and #876 take their own port without a race, so a busy port doesn't fail CI
  #418 made the BFF's start step move to another free port when its picked port is taken. #466 did the same for the
  egress proxy's start step, and #876 for the Postgres container that #133's Before hook starts. Each of them proves
  it with taken-port scenarios. In those, a stand-in the test starts for itself, called "the other program" in their
  feature files, takes the port the program under test is about to start on, so the program has to move.
  Today the stand-in gets that port in two moves. First a free port is found, then the stand-in binds it. The suite
  runs in parallel workers (#390), so in the gap between those two moves another worker's server can take the
  port. Then the stand-in can't bind it, and the scenario fails. Worse, the failure is raised inside the start step,
  or inside the Before hook under test, so it reads as if the start step or the hook had failed, when only the
  scenario's own setup did.
  With this item, the stand-in takes a port of its own without that race, and the program under test is offered
  the port the stand-in holds. If the stand-in can't take any port at all, the scenario fails as a failed setup,
  and the failure doesn't blame the start step or the Before hook.
  In these scenarios, "another process" is a server the test starts for itself, outside the taken-port scenario. It
  takes a port at the moment the test chooses, and it records every connection it gets. Each taken-port scenario
  runs on its own, as the suite runs it, so the test can read whether it passed and what its failure said.

  Rule: When another process takes the stand-in's port first, the stand-in takes another port, the program under test is offered that port, and the scenario passes

    @ac-1
    Scenario Outline: Another process takes the stand-in's port in the gap, and the <program> scenario still passes
      Given another process will take the port the stand-in of "<scenario>" picks, after the pick and before the stand-in takes it
      When the scenario "<scenario>" of #<item> runs
      Then that scenario passes
      And the stand-in in that scenario took a port the other process doesn't hold
      And the <program> that scenario started was offered the port the stand-in took
      And the <program> that scenario started runs on a port other than the one the stand-in took
      And the other process received no connection

      Examples: the egress proxy of #466
        | item | program      | scenario                                                                           |
        | 466  | egress proxy | The picked port is taken just before the proxy binds it, so the proxy starts on another free port |

      @db
      Examples: the BFF of #418
        | item | program | scenario                                                                       |
        | 418  | BFF     | The picked port is taken just before the BFF binds it, so the BFF starts on another free port |

      Examples: the Postgres container of #876
        | item | program            | scenario                                                                                         |
        | 876  | Postgres container | The picked port is taken just before the container binds it, so the container starts on another free port |

    @ac-1
    Scenario Outline: Another process takes the port of each of the two stand-ins in the gap, and the <program> scenario still passes
      Given another process will take each port the stand-ins of "<scenario>" pick, after each pick and before the stand-in takes it
      When the scenario "<scenario>" of #<item> runs
      Then that scenario passes
      And each of the 2 stand-ins in that scenario took a port no other process holds
      And the <program> that scenario started runs on a port neither stand-in took
      And no other process received a connection

      Examples: the egress proxy of #466
        | item | program      | scenario                                                             |
        | 466  | egress proxy | The first two ports picked are both taken, so the proxy starts on a third |

      @db
      Examples: the BFF of #418
        | item | program | scenario                                                           |
        | 418  | BFF     | The first two ports picked are both taken, so the BFF starts on a third |

      Examples: the Postgres container of #876
        | item | program            | scenario                                                                 |
        | 876  | Postgres container | The first two ports picked are both taken, so the container starts on a third |

    @ac-1
    Scenario Outline: Another process takes the first port each stand-in of #<item> picks, and every taken-port scenario of #<item> passes
      Given in each taken-port scenario of #<item>, another process will take the first port each stand-in picks, after the pick and before the stand-in takes it
      When every taken-port scenario of #<item> runs
      Then each of those scenarios passes
      And no other process received a connection

      Examples: the egress proxy of #466
        | item |
        | 466  |

      @db
      Examples: the BFF of #418
        | item |
        | 418  |

      Examples: the Postgres container of #876
        | item |
        | 876  |

  Rule: When the stand-in can't take any port, the scenario fails as a failed setup, not as a failed start step or Before hook

    @ac-2
    Scenario Outline: The stand-in of a #<item> scenario can't take any port, so the scenario's setup fails
      Given every port the stand-in of "<scenario>" tries to take is held by another process
      When the scenario "<scenario>" of #<item> runs
      Then that scenario fails
      And its failure says the scenario's setup failed because the stand-in couldn't take a port
      And its failure doesn't say <under test> failed
      And the <program> that scenario would start was never started

      Examples: the egress proxy of #466
        | item | program      | under test     | scenario                                                                           |
        | 466  | egress proxy | the start step | The picked port is taken just before the proxy binds it, so the proxy starts on another free port |

      @db
      Examples: the BFF of #418
        | item | program | under test     | scenario                                                                       |
        | 418  | BFF     | the start step | The picked port is taken just before the BFF binds it, so the BFF starts on another free port |

      Examples: the Postgres container of #876
        | item | program            | under test          | scenario                                                                                         |
        | 876  | Postgres container | the Before hook     | The picked port is taken just before the container binds it, so the container starts on another free port |

    @ac-2
    Scenario Outline: The stand-in of a #<item> scenario whose start is meant to fail can't take any port, and the failure still blames the setup
      Given every port the stand-in of "<scenario>" tries to take is held by another process
      When the scenario "<scenario>" of #<item> runs
      Then that scenario fails
      And its failure says the scenario's setup failed because the stand-in couldn't take a port
      And its failure doesn't say <under test> failed

      Examples: the egress proxy of #466
        | item | under test     | scenario                                                                                   |
        | 466  | the start step | The proxy never comes up while another program answers on the picked port, so the start step fails |

      @db
      Examples: the BFF of #418
        | item | under test     | scenario                                                                               |
        | 418  | the start step | The BFF never comes up while another program answers on the picked port, so the start step fails |
