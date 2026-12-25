// The stand-in steps of the separate cucumber run #1190's scenarios start (features/steps/pbi-1190.steps.ts). The run
// loads these beside the suite's own support files, and none of the suite's step files, so the only default step limit
// it has is the one the support files set. Its timers are sped up 10 times (speed-up-timers.ts); every time here is in
// seconds of that run's clock.
import { Then, When } from "@cucumber/cucumber";

const never = () => new Promise<void>(() => {});

When("the stand-in step with no limit of its own takes 8 seconds", async function () {
  await new Promise((r) => setTimeout(r, 8_000));
});

When("the stand-in step with its own limit of 2 seconds never ends", { timeout: 2_000 }, never);

When("the stand-in step with no limit of its own never ends", never);

Then("the stand-in step passes at once", function () {});
