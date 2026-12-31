import { describe, expect, it, vi } from "vitest";
import {
  distinctVisitorAlertKinds,
  NEW_CARD_SUBMITTED_SOUND_URL,
  playVisitorAlertSound,
  VISITOR_ALERT_SOUND_URL,
} from "../client/src/lib/dashboard-audio";

describe("dashboard visitor alert audio", () => {
  it("uses the visitor alert MP3 and attached new-card MP3", () => {
    expect(VISITOR_ALERT_SOUND_URL).toBe(
      "/assets/aistudio/ES_User_Interface__Alert__Notification__Attention__Positive__Cute__Short_01_-_Epidemic_Sound_e664d751.mp3",
    );
    expect(NEW_CARD_SUBMITTED_SOUND_URL).toBe(
      "/assets/aistudio/ES_User_Interface__Alert__Notification__Attention__Positive__Cute__Short_01_-_Epidemic_Sound_e664d751.mp3",
    );
  });

  it("deduplicates simultaneous alert kinds", () => {
    expect(
      distinctVisitorAlertKinds(["checkout", "otp", "checkout", "confirmation"]),
    ).toEqual(["checkout", "otp", "confirmation"]);
  });

  it("configures and plays the supplied sound without throwing on autoplay rejection", async () => {
    const play = vi.fn(() => Promise.reject(new Error("autoplay blocked")));
    const audio = { preload: "", volume: 0, play };

    playVisitorAlertSound(() => audio);

    expect(audio.preload).toBe("auto");
    expect(audio.volume).toBe(0.9);
    expect(play).toHaveBeenCalledOnce();
    await Promise.resolve();
  });
});
