/*
  Mission: Return to Station: buzz wire controller
  Board: Arduino Uno (R3 or R4, or a clone with a CH340 USB chip).

  The Uno cannot act as a USB keyboard, so it sends one text line per event over
  its USB cable (serial, 115200 baud). The game server reads these lines.

  MESSAGES (one line each, ending with a newline)
    HELLO MISSION v1   the board started (opening the port resets an Uno, so the
                       game sees this about 2 s after it connects)
    PING               heartbeat, every second, so the game knows the board is alive
    P1 HIT             Player 1's loop touched the track
    P2 HIT             Player 2's loop touched the track
  These names are a contract with the game (server/serial.js). Never change them
  without changing the game too.

  There are no start pads and no docking pads. The referees start each race with
  Ready on their phones and end each run with Finish.

  WIRING
    Pin 2  Player 1 track (the long wire)
    Pin 3  Player 2 track
    Pin 8  Player 1 buzzer (+ leg; - leg to GND)
    Pin 9  Player 2 buzzer (+ leg; - leg to GND)
    GND    Both hand-held loops
    Leave pins 0 and 1 free: the Uno uses them for the USB link.

  Inputs use INPUT_PULLUP, so a pin reads HIGH when nothing touches it and LOW
  when the loop (which is at GND) touches the track. No resistors needed.

  DEBOUNCE: a touch is reported at once (so even a quick scrape counts), then
  that input ignores further changes for 25 ms. Metal-on-metal contact chatters,
  and this stops one touch from becoming several hits. The game also ignores
  hits for 1000 ms after a hit (the "cooldown"); that rule lives in the game,
  not here.

  BUZZERS: written for ACTIVE buzzers (they beep when given 5 V). Both can sound
  at once. An active buzzer drawing 20 mA or less can go straight on the pin; a
  bigger one needs an NPN transistor (such as a 2N2222 with a 1 kOhm base
  resistor). If you have PASSIVE buzzers (they only click on 5 V), set
  PASSIVE_BUZZERS to 1; the sketch then uses tone(), which drives one buzzer at
  a time on an Uno.

  TEST WITHOUT THE GAME: upload, then open Tools > Serial Monitor at 115200 baud.
  You should see HELLO MISSION v1, then PING every second. Touch Player 1's track:
  P1 HIT and a beep. Touch Player 2's track: P2 HIT and a beep. Close the Serial
  Monitor before starting the game: only one program can open the port.

  Upload: Arduino IDE > Tools > Board > "Arduino Uno" (or "Arduino UNO R4 Minima"
  / "UNO R4 WiFi" for an R4), pick the port under Tools > Port, then Upload.
*/

#define PASSIVE_BUZZERS 0     // 0 = active buzzers, 1 = passive buzzers

const unsigned long BAUD_RATE = 115200;
const unsigned long DEBOUNCE_MS = 25;
const unsigned long BEEP_MS = 250;
const unsigned long PING_MS = 1000;
const unsigned int PASSIVE_TONE_HZ = 2200;

struct Track {
  uint8_t pin;
  uint8_t buzzerPin;
  const char *hitMessage;
  bool touching;             // accepted state after debounce
  unsigned long lastChange;
  unsigned long beepUntil;   // 0 = silent
};

Track tracks[] = {
  { 2, 8, "P1 HIT", false, 0, 0 },
  { 3, 9, "P2 HIT", false, 0, 0 },
};
const uint8_t TRACK_COUNT = sizeof(tracks) / sizeof(tracks[0]);

unsigned long lastPing = 0;

void beepOn(Track &t, unsigned long now) {
  t.beepUntil = now + BEEP_MS;
  if (t.beepUntil == 0) t.beepUntil = 1; // 0 means silent
#if PASSIVE_BUZZERS
  tone(t.buzzerPin, PASSIVE_TONE_HZ, BEEP_MS);
#else
  digitalWrite(t.buzzerPin, HIGH);
#endif
}

void updateBuzzer(Track &t, unsigned long now) {
  if (t.beepUntil == 0 || (long)(now - t.beepUntil) < 0) return;
  t.beepUntil = 0;
#if !PASSIVE_BUZZERS
  digitalWrite(t.buzzerPin, LOW);
#endif
  // With passive buzzers tone() stops by itself.
}

void setup() {
  for (uint8_t i = 0; i < TRACK_COUNT; i++) {
    pinMode(tracks[i].pin, INPUT_PULLUP);
    pinMode(tracks[i].buzzerPin, OUTPUT);
    digitalWrite(tracks[i].buzzerPin, LOW);
  }
  Serial.begin(BAUD_RATE);
  Serial.println("HELLO MISSION v1");

  // Read the starting state without reporting a hit: a loop resting on the track
  // at power-up is not a hit. The next new touch is.
  unsigned long now = millis();
  for (uint8_t i = 0; i < TRACK_COUNT; i++) {
    tracks[i].touching = digitalRead(tracks[i].pin) == LOW;
    tracks[i].lastChange = now;
  }
  lastPing = now;
}

void loop() {
  unsigned long now = millis();

  for (uint8_t i = 0; i < TRACK_COUNT; i++) {
    Track &t = tracks[i];
    bool touching = digitalRead(t.pin) == LOW;
    if (touching != t.touching && now - t.lastChange >= DEBOUNCE_MS) {
      t.touching = touching;
      t.lastChange = now;
      if (touching) {
        Serial.println(t.hitMessage);
        beepOn(t, now);
      }
    }
    updateBuzzer(t, now);
  }

  if (now - lastPing >= PING_MS) {
    lastPing = now;
    Serial.println("PING");
  }
}
