# Mission: Return to Station

A two-player buzz wire race for the Astronomy, Electrical and Computer clubs. Each loop
is a ship racing back to the space station before a growing black hole swallows it; the
wire is its flight path. One laptop runs everything and shows the race on the projector.
Two referee phones control each side. No internet is needed on the day.

Each board has only the track (the wire) and the hand-held loop. There are no start pads,
no docking pads and no buzzers: the referees start each race with **Ready** on their
phones and end each run with **Finish**, and every sound comes from the laptop.

```
 Buzz wire boards ──► Arduino Uno ── USB cable (serial text: "P1 HIT") ──► Laptop: game server (Node.js)
                                                                              │
                                                     display page ◄───────────┤──► projector
 Referee phone 1 ──── Wi-Fi ─────────────────────────────────────────────────┤
 Referee phone 2 ──── Wi-Fi ─────────────────────────────────────────────────┘
```

## 1. Install (once, needs internet)

1. Install **Node.js LTS** from <https://nodejs.org>.
2. Open a terminal in this folder and run:

   ```
   npm install
   ```

After this, the game runs with no internet. The font, QR codes and sounds are all local.

A laptop set up before the Arduino Uno version needs `npm install` once more (it adds the
`serialport` package that reads the Uno). `start.bat` does this by itself.

## 2. Start

```
npm start
```

On Windows you can also double-click **start.bat**, or the **Mission Return to
Station** shortcut with the black hole icon.

**The shortcut.** It does exactly what `start.bat` does. Shortcuts store the full path of
the folder, so make it once on each laptop (and again if you move the folder):

```
powershell -ExecutionPolicy Bypass -File launcher\make_shortcut.ps1
```

This puts one shortcut in this folder and one on the Desktop. The icon is
`launcher/mission.ico`, made from `art/blackhole_icon.png` by `python tools/make_icon.py`.

The terminal prints the links, and **two tabs** open in the browser:

* the **Connect tab** with the two referee QR codes. Keep it open so you can reconnect a
  phone later.
* the **game display tab**. Click it and press **F** for fullscreen.

If you close the display tab, open it again from the Connect tab (**Open the game
display tab**). The Connect tab shows whether a display tab is already open, because two
displays would play every sound twice.

**Updates.** If the game files are updated while it runs, every open page (display and
phones) reloads itself within a few seconds. A race in progress is not lost. Changes to
the game rules in `server/` need a restart: press Ctrl+C and run `npm start` again; the
phones reconnect and reload by themselves.

```
1. Connect the referee phones (QR codes):         http://localhost:3000/connect
2. Display (this laptop, press F for fullscreen): http://localhost:3000/
Referee phone, Player 1:                          http://192.168.1.23:3000/ref/1?k=ab3cd
Referee phone, Player 2:                          http://192.168.1.23:3000/ref/2?k=ab3cd
Admin (this laptop only):                         http://localhost:3000/admin
```

Keep the black server window open for the whole event.

The first time it starts, Windows may ask whether Node.js may use the network. Tick
**Private networks** and click **Allow**. If you clicked Cancel by mistake, open
*Windows Security > Firewall > Allow an app through firewall* and tick Node.js.

## 3. Connect the referee phones

You do this **once, at the start of the event**, not before every race.

1. Connect both phones to **the same Wi-Fi as the laptop**.
2. The Connect page (`http://localhost:3000/connect`) shows one QR code per referee.
   Scan each with that referee's phone camera and open the link.
3. The phone shows a green dot and "Connected", and the Connect page shows "Phone
   connected" under its code.
4. Switch to the display tab, click it, and press **F** for fullscreen.

The phones stay on their referee page for the whole event and reconnect by themselves
if the Wi-Fi drops or the screen locks. The display shows "Referee phone connected"
under each side on the idle screen; if one says "not connected", reopen the page on that
phone (it is in the browser history) or scan again in the Connect tab.

The `?k=…` at the end of the link is a short key that stops people in the audience from
controlling the game. It stays the same across restarts. To change it, delete
`data/referee-key.json` and restart.

**If the phones cannot open the link.** University and venue Wi-Fi often blocks devices
from reaching each other. Use a hotspot instead:

* **Laptop hotspot (easiest).** On Windows, go to *Settings > Network & internet > Mobile
  hotspot* and turn it on. Connect both phones to that hotspot. Then open
  `http://localhost:3000/admin` and, under *Address for phones*, pick the address that
  starts with `192.168.137.` Save, and the QR codes update.
* **Phone hotspot.** Turn on a hotspot on a spare phone, connect the laptop and both
  referee phones to it, and restart the game (or pick the new address on `/admin`).

If the address on the QR code looks wrong (for example a VirtualBox or VPN adapter),
choose the right one on `/admin`.

## 4. Run a race

| Step | What happens |
| --- | --- |
| Idle | Top scores, a space fact, "Waiting for players", whether each referee phone is connected, and the board status ("Board connected"). The QR codes are on the Connect tab. |
| Referees | Type the player's name and press **Ready**. No race of any kind starts until the player is Ready. |
| Countdown | When both are ready: 3, 2, 1, GO with beeps. Both fuel timers start exactly at GO. Players hold the loop at the start of the track. |
| False start | The referee's call: if a player moves off early, the referee presses **Reset** and both press Ready again. Nothing is saved. |
| Racing | 60 s of fuel and 3 shields. A touch on the wire costs a shield, then hits are ignored for 1 s. |
| Finish | When the loop reaches the end of the track, that player's referee taps **Finish**. The finish time is the moment of the tap, so tap as the loop arrives. |
| Done | A player is done when the referee taps Finish ("Docked"), they lose all shields ("Shields down") or run out of fuel ("Out of fuel"). |
| Result | The higher score wins (see below). Finishing always beats not finishing. If nobody finished, the one who lasted longer wins, then the one with more shields left, otherwise "Tie: rematch". The result shows for 3 s, then the scores. |

**Score: a race against time.** Only a finished run scores:

```
score = seconds of fuel left × 10  +  shields left × 100
```

Example: finishing at 34.2 s with 2 shields leaves 25.8 s of fuel, so 258 + 200 = **458
points**. One shield is worth 10 seconds, so a careful run can beat a faster, messier
one. While racing, each half shows the score the player would get if they finished right
now, counting down with the fuel. Shields down or out of fuel scores 0. Both numbers can
be changed on `/admin`.

**Solo race.** One referee types a name, presses **Ready**, then **Start solo race**
(it stays off until the player is Ready). The other side sits out: the solo player's
flight opens out to fill the whole screen, and folds back to two halves after the race. A
finished solo run goes on the leaderboard. If the other referee presses Ready first, a normal two-player race
starts instead.

**Escape the black hole.** Behind each ship a black hole sits at the outer edge of the
screen. It grows faster and faster as the fuel runs down. Finishing means docking at the
station and escaping: the black hole shrinks away and the station appears. Running out of fuel means being
swallowed: the ship spins and is pulled into it. Player 2's half is a mirror image of
Player 1's, so both players see exactly the same thing.

**The cockpit.** The screen is the ship's cockpit canopy: an ice-blue frame and a
targeting ring around each ship. The ring's arcs are the shields (one arc each, dark red
once lost); it flashes red on a hit and turns green on docking.

**The ship shows the player's state.** Full shield bubble at 3 shields, a cracked bubble
at 2, no bubble at 1, a smoking ship when shields are down, and the laurel ship when
finished.

**Sound.** The boards have no buzzers: every sound comes from the display tab, so the
laptop (or the projector) must have its speakers on and turned up. Player 1's sounds lean
to the left speaker and Player 2's to the right.

**Referee buttons**

* **Test hit**: the same as the loop touching the wire, for trying the game without the
  boards. Turn it off on `/admin` (*Test hit button on referee phones*) before the event.
* **Undo hit**: gives one shield back (never above 3). Use it for a false hit, during the
  race or on the result screen. If a false hit caused "Shields down" and there is fuel
  left, the player is back in the race.
* **Finish** (a quick tap): the normal way every run ends. Tap the moment the loop reaches
  the end of the track; the finish time is the moment of the tap.
* **Undo finish**: Finish was tapped by mistake. The player is back in the race with the
  same fuel clock, as long as there is fuel left. It also works on the result screen
  (the race reopens and the saved result is removed).
* **Reset** (a quick tap): ends the round at once, also for a false start. Nothing from
  it is saved.
* **Board disconnected** (red box): the Uno dropped out during the race. The race keeps
  running but hits are not counted until it is back (it reconnects by itself within 2 s
  of being plugged in). The referees decide whether to restart the round.

**Laptop keys** (on the display page, if the phones lose Wi-Fi)

| Key | Action |
| --- | --- |
| Enter | Both players ready (starts the countdown) |
| Backspace | Reset the round |
| F | Fullscreen on or off |
| F2 | Debug panel: test buttons, last keys received, connected phones, race state, frame rate |

**Test without the boards.** With *Keyboard simulation* on (the default, on `/admin`)
and the display tab in front, **Q** is a Player 1 hit and **U** a Player 2 hit, exactly
like the Uno's `P1 HIT` and `P2 HIT`. Or press **F2** and click a player's **Hit** test
button. The referees finish runs with **Finish** as usual. The keyboard layout does not
matter (an Arabic layout works too).

**Leaderboard ("Top scores").** Only finished runs count. Highest score first, then the
faster time, then more shields. The top 10 are shown.

## 5. Settings and results

Open `http://localhost:3000/admin` on the laptop (it does not open on phones).

* Fuel, shields, hit cooldown, countdown, result screen time, score points, colours, the
  board's serial port, keyboard simulation and its keys, the phone address and the space
  facts. Changes apply from the next round.
* **Board (Arduino Uno)** shows the board status (Connected, Not found, Port busy, No
  heartbeat) and a **Serial port** picker: *Automatic* finds an Arduino or a CH340 clone.
  If the laptop has several USB serial ports, choose the Uno's (it is the one that appears
  when you plug it in; press *Refresh the port list*). A new port is used when no race is
  running.
* **Export all races to CSV** downloads every race with times, names, results and the
  time of every hit.
* **Reset scores** empties the top scores list. The race records stay in the CSV. The
  same button is on the Connect tab. Both only work on the laptop, never from a phone.

The same settings live in `config/settings.json`. Results are saved to
`data/results.json` after every race, so a restart loses nothing.

**Text.** Every visible text on the display and phones is in `public/js/strings.js`.
The space facts are in `config/settings.json` or on `/admin`.

**Art.** Put PNG files with transparent backgrounds in `public/assets/` with these exact
names: `background.png`, `satellite_p1.png`, `satellite_p2.png`, `debris_1.png`,
`debris_2.png`, `debris_3.png`, `meteoroid_1.png`, `meteoroid_2.png`, `shield_full.png`,
`shield_broken.png`, `spark.png`, `station.png`, `logo.png`. Any file that is missing is
drawn in code, so the game never breaks. Reload the display page after adding files.

The black hole is `public/assets/blackhole.png`, made from `art/blackhole_source.png` by
`python tools/prepare_blackhole.py`. If it is missing, a simple black hole is drawn in
code. `art/blackhole_source.png` is third-party artwork: fine for a club event, but check
you may use it before showing the game publicly or recording it, or replace it with your
own picture.

The spaceship state pictures are in `public/assets/ship/` and were made from the files in
`art/` by `python tools/prepare_ship_art.py` (needs Pillow and NumPy). Run it again
after replacing any of the source pictures.

## 6. The boards and the firmware

One **Arduino Uno** reads both boards. It sends one line of text per event over its USB
cable, and the game server reads them (no keyboard, so it does not matter which window is
in front).

| Line from the Uno | Meaning |
| --- | --- |
| `HELLO MISSION v1` | The Uno started. Opening the port resets an Uno R3, so this arrives about 2 s after the game connects. |
| `PING` | Heartbeat, every second. |
| `P1 HIT` / `P2 HIT` | That player's loop touched the track. |

### Wiring (Arduino Uno)

| Pin | Connects to |
| --- | --- |
| 2 | Player 1 track (the long wire) |
| 3 | Player 2 track |
| GND | Both hand-held loops |
| USB | The laptop (power and data) |

The inputs use the internal pull-up resistors, so no extra resistors are needed. A touch
pulls the pin to GND. Leave pins 0 and 1 free: the Uno uses them for the USB link. Power
comes only from the USB cable. There are no buzzers on the boards: all sound comes from
the laptop. The Uno's on-board **L** LED lights while either loop touches its track,
which helps when checking the wiring.

### Upload the firmware

1. Install the **Arduino IDE**.
2. Open `firmware/mission_control/mission_control.ino`.
3. *Tools > Board*: **Arduino Uno** (for an Uno R4: *Arduino UNO R4 Minima* or *UNO R4
   WiFi*). Pick the port under *Tools > Port*.
4. Click **Upload**. Stop the game and close the Serial Monitor first: the upload needs the
   port.

**Clone boards.** Many cheap Unos use a **CH340** USB chip. If Windows does not show a
port for it, install the CH340 driver (search "CH340 driver" on the WCH website), then
plug the board in again.

### Test a board with the Serial Monitor

Before starting the game:

1. In the Arduino IDE, open *Tools > Serial Monitor* and set it to **115200 baud**.
2. You should see `HELLO MISSION v1`, then `PING` once a second.
3. Touch Player 1's track with Player 1's loop: `P1 HIT`, and the Uno's **L** LED lights
   while you touch. Touch Player 2's track: `P2 HIT` and the LED.
4. Each touch should give exactly one `HIT` line. Several lines for one quick touch mean a
   loose connection. Nothing at all means check the wire to that pin, and that the loop is
   connected to GND.
5. Leave both boards untouched for a minute: only `PING` lines should appear.
6. **Close the Serial Monitor** before starting the game. Only one program can open the
   port; while it is open, the game shows "Board port busy".

Then start the game: the idle screen, the Connect tab and `/admin` should say **Board
connected**. F2 on the display shows the last lines received.

## 7. Event-day checklist

**One week before:** run at least 5 full races with real players on the real projector.
Note any false or missed hits and adjust the fuel time and cooldown on `/admin`. Check
the text can be read from the back of the room, and that the hit sound can be heard over a
noisy crowd (the boards have no buzzers, so the speakers are the only warning).

**On the day**

- [ ] Laptop on mains power. Sleep, screen saver and notifications off (Windows: turn
      on *Do not disturb*).
- [ ] Double-click the **Mission Return to Station** shortcut (or run `npm start`). In the
      Connect tab, scan both QR codes with the referee phones (once for the whole event).
      Then switch to the display tab, click it and press **F**.
- [ ] Arduino IDE Serial Monitor **closed**. The idle screen says **Board connected**
      (if not, see the table below, or choose the port on `/admin`).
- [ ] Do the Serial Monitor test on both boards if anything was moved (then close it).
- [ ] **Sound.** Speakers on and the Windows volume up (check the right output device if
      the projector is on HDMI). Press **Q** and **U** on the display (or the F2 Hit
      buttons) during the test race to hear both hit sounds.
- [ ] On `/admin`, untick *Test hit button on referee phones* and save. You can also
      untick *Keyboard simulation* so a stray key press cannot count as a hit.
- [ ] Referees know the routine: **Ready** to start, **Finish** the moment the loop reaches
      the end, **Undo finish** for a mistaken tap, **Reset** for a false start.
- [ ] Both referee phones charged, connected (green dot), referee pages open. Set the
      phones' screen timeout to 10 minutes or more.
- [ ] Spares: a loop, wire, tape, a **USB cable** (a data cable, not charge-only), a
      flashed spare Uno, and a phone hotspot ready to turn on.
- [ ] One test race before the doors open. Press Backspace before anyone finishes (a reset
      round is not saved), or press **Reset scores** on the Connect tab afterwards.
- [ ] At the end, open `/admin` and **Export all races to CSV**.

**If something goes wrong**

| Problem | Fix |
| --- | --- |
| No sound | Click the display tab once (or press F). Then check the Windows volume and output device (HDMI to the projector, or the laptop speakers), and that the display tab is not muted (right-click the tab). |
| Hits do not count | Check the board status on the idle screen or F2. F2 shows the last lines from the Uno: a touch should add `P1 HIT` or `P2 HIT`. If nothing arrives, do the Serial Monitor test. |
| "Board not found" | Check the USB cable (some cables only charge). A clone Uno may need the CH340 driver. If the laptop has several USB serial ports, choose the Uno's on `/admin`. |
| "Board port busy" | The Arduino Serial Monitor (or another program) has the port open. Close it; the game connects within 2 s. |
| "Board not responding (no heartbeat)" | The port is open but no lines arrive: the wrong sketch is on the board, or it is stuck. Upload the firmware again, or unplug and plug in the USB cable. |
| "Board disconnected" during a race | The race keeps running but hits are not counted. Plug the cable back in (it reconnects by itself); the referees decide whether to Reset and rerun. |
| A player started early (false start) | The referee presses **Reset**, then both press Ready again. |
| Finish was tapped by mistake | The referee presses **Undo finish**. |
| Phone says "Reconnecting…" | Wait a few seconds. It reconnects by itself. If not, check the Wi-Fi, or press Enter on the laptop to start the race. |
| A phone lost its page | Open it again from the browser history, or scan its code again in the Connect tab (`/connect`). |
| Start solo race is greyed out | Press **Ready** first. |
| A hit did not happen | The referee presses **Undo hit**. |
| Clicked the shortcut but the game was already running | Nothing breaks: it opens the running game's Connect tab and closes. Only one copy of the game can run at a time. |
| "Port 3000 is used by another program" | Another program has taken port 3000. Close it, or start with `set PORT=3001 && npm start`. |
| Display shows "Lost contact with the game server" | The black server window was closed. Run `npm start` again. The race state and results are kept. |

## 8. For developers

```
server/          Node.js server: game rules (game.js), the Uno serial link (serial.js), score (scoring.js), saving (store.js), settings
public/          display (index.html), referee (ref.html), connect (connect.html), admin (admin.html)
firmware/        Arduino Uno sketch (serial lines: HELLO, PING, P1 HIT, P2 HIT)
config/          settings.json
data/            results.json and the referee key (created at run time, not in git)
launcher/        shortcut icon and make_shortcut.ps1
art/             source pictures (ships, black hole, icon)
test/            game.test.js (rules), serial.test.js (Uno link) and e2e/race_e2e.py (real browser)
tools/           prepare_ship_art.py, prepare_blackhole.py, make_icon.py
start.bat        Windows starter (installs packages on first run, then starts the game)
```

* Rules and serial tests (fast, no browser, no Uno): `npm test`
* A pretend Uno for trying the game without hardware: `npm start -- --mock-serial`. It
  sends HELLO and PING; tests send it lines and unplug it through `POST /api/mock-serial`
  (laptop only, only in this mode), for example `{"data": "P1 HIT\r\n"}` or
  `{"action": "unplug"}` (also `plug`, `stopPing`, `startPing`).
* Browser tests (Playwright): `pip install playwright`, then `python -m playwright install chromium`
  (or have Edge or Chrome installed), then `python test/e2e/race_e2e.py`. The test uses
  port 3199, a throwaway results file and the pretend Uno, so it never touches the real
  leaderboard or a real board.

The server owns the state and the clock (a monotonic clock, not the wall clock), so
refreshing any page never loses a race.
