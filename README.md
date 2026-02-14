# Minecraft Account Dashboard

Web dashboard for managing multiple Minecraft bot accounts. Connect, control, and script multiple alts from one browser tab.

Built with [mineflayer](https://github.com/PrismarineMC/mineflayer) + Express + Socket.IO.

---

## Quick Start

```bash
npm install
cp EXAMPLE.accounts.yml accounts.yml   # edit with your server + emails
npm start                               # opens at http://localhost:3000
```

First time connecting an account? A Microsoft auth link + code will show up in the dashboard — open it, sign in, done. Tokens cache so you only do this once.

---

## What It Does

**Dashboard** — select bots, run commands, view GUIs, run scripts, read logs. Everything in one page.

**Scripts** — automation engine with loops, conditionals, GUI interaction, and per-bot variables.

**Server transfers** — handles Velocity/BungeeCord proxy hops automatically. Scripts pause and resume, tab completion updates to the new server's commands.

---

## Config

Copy `EXAMPLE.accounts.yml` to `accounts.yml` (or just add accounts from the UI):

```yaml
server:
  host: mc.example.com
  port: 25565
  version: "1.20.4"
  loginDelay: 5000        # ms between each account login

accounts:
  - alt1@outlook.com
  - alt2@outlook.com
```

---

## Script Reference

One command per line. `#` for comments.

**Commands**

```
cmd /command          server command (auto-adds / if missing)
say message           chat message
click 11              click GUI slot
close                 close current GUI (alias: closegui)
wait 2000             wait ms
waitgui               wait for GUI to open (optional timeout: waitgui 5000)
waitclose             wait for GUI to close
loop                  restart from top (optional limit: loop 10)
attack                attack mobs + wander (optional radius: attack 30)
stop                  stop attacking/wandering
walk 100 64 200       pathfind to coords
wander 20             wander within radius
```

**Conditionals** — skip the next line if condition is false:

```
ifgui                 true if a GUI is open
ifnogui               true if no GUI is open
ifhp > 10             compare health (operators: > < >= <= =)
```

**Variables** — replaced per-bot at runtime:

```
{username}  {health}  {x}  {y}  {z}
```

**Example — dungeon farm loop:**

```
cmd /dungeon
waitgui
click 11
waitclose
wait 2000
cmd /spawn
wait 3000
loop
```

**Example — heal when low:**

```
ifhp < 10
cmd /heal
wait 1000
loop
```

**Example — per-bot announce:**

```
say {username} at {x} {y} {z}
wait 5000
loop
```

---

## Keyboard Shortcuts

| Key | Action |
|-----|--------|
| `Tab` | Autocomplete server commands |
| `Up/Down` | Command history |
| `Ctrl+Enter` | Run script |
| `Ctrl+S` | Save script |

---

## UI Features

- Bot chips with live health, position (click to copy), GUI/script badges, loop counter
- Select/deselect bots — commands only affect selected
- Disconnect individual bots with reconnect button
- Log with timestamps, search filter, auto-scroll toggle, export to .txt
- Tab title flashes when auth codes arrive in background
- Chips flash red on bot death/kick
- Mobile responsive

---

## Project Structure

```
index.js               server + bot logic
public/index.html      dashboard UI
commands/              bot commands (attack, walk, wander, etc.)
scripts/               saved scripts (gitignored)
.auth-cache/           Microsoft auth tokens (gitignored)
accounts.yml           your config (gitignored)
EXAMPLE.accounts.yml   example config to copy
```

---

## Troubleshooting

| Problem | Fix |
|---------|-----|
| Won't authenticate | Check the dashboard log for the blue auth link. Delete `.auth-cache/` to force re-auth. |
| Disconnects instantly | Verify `version` in config matches the server. Increase `loginDelay` for anti-bot servers. |
| Tab complete empty | Bot must be fully spawned in-game. Select at least one bot. |
| Port in use | `PORT=3001 npm start` |

---

## License

MIT - Jace Sleeman 2026
