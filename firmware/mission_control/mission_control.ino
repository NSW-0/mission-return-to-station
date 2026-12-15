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

  There are no start pads, no docking pads and no buzzers. The referees start each
  race with Ready on their phones and end each run with Finish. Every sound comes
  from the laptop (the game display page), so the board only reports touches.

  WIRING
    Pin 2  Player 1 track (the long wire)
    Pin 3  Player 2 track
    GND    Both hand-held loops
    Leave pins 0 and 1 free: the Uno uses them for the USB link.

  Inputs use INPUT_PULLUP, so a pin reads HIGH when nothing touches it and LOW
  when the loop (which is at GND) touches the track. No resistors needed.

  DEBOUNCE: a touch is reported at once (so even a quick scrape counts), then
  that input ignores further changes for 25 ms. Metal-on-metal contact chatters,
  and this stops one touch from becoming several hits. The game also ignores
  hits for 1000 ms after a hit (the "cooldown"); that rule lives in the game,
  not here.

  TEST WITHOUT THE GAME: upload, then open Tools > Serial Monitor at 115200 baud.
  You should see HELLO MISSION v1, then PING every second. Touch Player 1's track:
  P1 HIT. Touch Player 2's track: P2 HIT. The Uno's "L" LED also lights while any
  loop touches its track. Close the Serial Monitor before starting the game: only
  one program can open the port.

  Upload: Arduino IDE > Tools > Board > "Arduino Uno" (or "Arduino UNO R4 Minima"
  / "UNO R4 WiFi" for an R4), pick the port under Tools > Port, then Upload.
*/

const unsigned long BAUD_RATE = 115200;
const unsigned long DEBOUNCE_MS = 25;
const unsigned long PING_MS = 1000;

struct Track {
  uint8_t pin;
  const char *hitMessage;
  bool touching;             // accepted state after debounce
  unsigned long lastChange;
};

Track tracks[] = {
  { 2, "P1 HIT", false, 0 },
  { 3, "P2 HIT", false, 0 },
};
const uint8_t TRACK_COUNT = sizeof(tracks) / sizeof(tracks[0]);

unsigned long lastPing = 0;

void setup() {
  for (uint8_t i = 0; i < TRACK_COUNT; i++) pinMode(tracks[i].pin, INPUT_PULLUP);
  // The on-board "L" LED shows a touch, for checking the wiring by eye.
  pinMode(LED_BUILTIN, OUTPUT);
  digitalWrite(LED_BUILTIN, LOW);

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
  bool anyTouching = false;

  for (uint8_t i = 0; i < TRACK_COUNT; i++) {
    Track &t = tracks[i];
    bool touching = digitalRead(t.pin) == LOW;
    if (touching != t.touching && now - t.lastChange >= DEBOUNCE_MS) {
      t.touching = touching;
      t.lastChange = now;
      if (touching) Serial.println(t.hitMessage);
    }
    if (t.touching) anyTouching = true;
  }
  digitalWrite(LED_BUILTIN, anyTouching ? HIGH : LOW);

  if (now - lastPing >= PING_MS) {
    lastPing = now;
    Serial.println("PING");
  }
}
