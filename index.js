const mineflayer = require('mineflayer');
const fs = require('fs');
const path = require('path');
const YAML = require('yaml');
const { pathfinder, Movements } = require('mineflayer-pathfinder');
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

// --- Setup ---

const authCacheDir = path.join(__dirname, '.auth-cache');
if (!fs.existsSync(authCacheDir)) fs.mkdirSync(authCacheDir);

const scriptsDir = path.join(__dirname, 'scripts');
if (!fs.existsSync(scriptsDir)) fs.mkdirSync(scriptsDir);

// Mutable config - saved back to accounts.yml on changes
let config;
try {
  config = YAML.parse(fs.readFileSync('./accounts.yml', 'utf8'));
} catch (e) {
  config = {};
}
if (!config.server) config.server = { host: 'localhost', port: 25565, version: '1.20.4', loginDelay: 5000 };
if (!config.accounts) config.accounts = [];

function saveConfig() {
  fs.writeFileSync('./accounts.yml', YAML.stringify(config), 'utf8');
}

const bots = [];
const commands = new Map();
const manualDisconnects = new Set(); // emails of manually disconnected bots

const commandFiles = fs.readdirSync(path.join(__dirname, 'commands')).filter(f => f.endsWith('.js'));
for (const file of commandFiles) {
  const command = require(path.join(__dirname, 'commands', file));
  commands.set(command.name, command);
}

// Web server
const app = express();
const server = http.createServer(app);
const io = new Server(server);
app.use(express.static(path.join(__dirname, 'public')));

const _log = console.log.bind(console);
const _error = console.error.bind(console);
const _info = console.info.bind(console);
const _warn = console.warn.bind(console);

function fmtArgs(args) {
  return args.map(a => typeof a === 'object' ? JSON.stringify(a) : String(a)).join(' ');
}

console.log = (...args) => {
  const msg = fmtArgs(args);
  _log(...args);
  io.emit('log', { text: msg, type: 'info' });
};

console.error = (...args) => {
  const msg = fmtArgs(args);
  _error(...args);
  io.emit('log', { text: msg, type: 'error' });
};

console.info = (...args) => {
  const msg = fmtArgs(args);
  _info(...args);
  // Auth codes from prismarine-auth come through console.info
  const isAuth = msg.includes('microsoft.com/link') || msg.includes('[msa]');
  io.emit('log', { text: msg, type: isAuth ? 'auth' : 'info' });
};

console.warn = (...args) => {
  const msg = fmtArgs(args);
  _warn(...args);
  io.emit('log', { text: msg, type: 'error' });
};

// --- Bot Creation ---

function createBot(email, serverConfig, botIndex) {
  return new Promise((resolve, reject) => {
    console.log(`Authenticating: ${email}`);

    const bot = mineflayer.createBot({
      host: serverConfig.host,
      port: serverConfig.port,
      username: email,
      auth: 'microsoft',
      version: serverConfig.version || undefined,
      profilesFolder: authCacheDir,
      keepAlive: false
    });

    const spawnTimeout = setTimeout(() => {
      reject(new Error('Spawn timeout'));
      try { bot.quit(); } catch (e) {}
    }, 120000);

    let keepAliveTimeout = null;
    const TIMEOUT_MS = 90000;

    function resetKeepalive() {
      if (keepAliveTimeout) clearTimeout(keepAliveTimeout);
      keepAliveTimeout = setTimeout(() => {
        console.log(`${email} keepalive timeout`);
        bot._client.end('keepAliveTimeout');
      }, TIMEOUT_MS);
    }

    bot._client.on('packet', (data, meta) => {
      resetKeepalive();
      if (meta.name === 'keep_alive' || meta.name === 'keepalive') {
        bot._client.write('keep_alive', { keepAliveId: data.keepAliveId });
      }
      if (meta.name === 'ping') {
        try { bot._client.write('pong', { id: data.id }); } catch (e) {}
      }
    });

    bot.isTransferring = false;
    bot.manualDisconnect = false;

    bot._client.on('start_configuration', () => {
      if (keepAliveTimeout) clearTimeout(keepAliveTimeout);
      bot.isTransferring = true;
      console.log(`${email} entering configuration state`);
    });

    bot._client.on('state', (newState) => {
      if (newState === 'play') {
        resetKeepalive();
        console.log(`${email} entered play state`);
      }
    });

    bot._client.on('login', () => {
      if (bot.isTransferring) {
        console.log(`${email} transferred, reinitializing pathfinder...`);
        resetKeepalive();
        setTimeout(() => {
          try {
            const mcData = require('minecraft-data')(bot.version);
            bot.mcData = mcData;
            bot.defaultMove = new Movements(bot, mcData);
            if (bot.pathfinder) {
              bot.pathfinder.setMovements(bot.defaultMove);
              bot.pathfinder.setGoal(null);
            }
            bot.isAttacking = false;
            bot.isWandering = false;
            bot.currentTarget = null;
            bot.isTransferring = false;
            bot.emit('transferComplete');
            io.emit('botStatuses', getBotStatuses());
            console.log(`${email} ready after transfer`);
          } catch (e) {
            console.error(`${email} reinit error:`, e.message);
          }
        }, 1000);
      }
    });

    bot._client.on('end', () => {
      if (keepAliveTimeout) clearTimeout(keepAliveTimeout);
    });

    bot.accountEmail = email;
    bot.botIndex = botIndex;

    bot.once('spawn', () => {
      clearTimeout(spawnTimeout);
      console.log(`${bot.username} has spawned!`);
      bot.loadPlugin(pathfinder);
      const mcData = require('minecraft-data')(bot.version);
      bot.mcData = mcData;
      bot.defaultMove = new Movements(bot, mcData);

      bot.on('windowOpen', () => sendBotGui(botIndex));
      bot.on('windowClose', () => io.emit('guiClose', { botIndex }));

      bot.on('message', (jsonMsg, position) => {
        if (position === 'game_info') return;
        const text = jsonMsg.toString();
        if (text.trim()) {
          _log(`[${bot.username}] ${text}`);
          io.emit('log', { text: `[${bot.username}] ${text}`, type: 'chat', botIndex });
        }
      });

      resolve(bot);
    });

    bot.on('respawn', () => {
      console.log(`${bot.username} changed world, reinitializing...`);
      const mcData = require('minecraft-data')(bot.version);
      bot.mcData = mcData;
      bot.defaultMove = new Movements(bot, mcData);
      bot.pathfinder.setMovements(bot.defaultMove);
      bot.pathfinder.setGoal(null);
      bot.isAttacking = false;
      bot.isWandering = false;
      bot.currentTarget = null;
    });

    bot.on('error', (err) => {
      if (err.message.includes('timed out')) {
        console.log(`${email} timed out`);
      } else {
        console.error(`Error for ${email}:`, err.message);
      }
    });

    bot.on('kicked', (reason) => {
      console.log(`${bot.username} was kicked:`, reason);
      io.emit('botAlert', { botIndex, type: 'kicked', username: bot.username });
    });

    bot.on('death', () => {
      console.log(`${bot.username} died`);
      io.emit('botAlert', { botIndex, type: 'death', username: bot.username });
    });

    bot.on('end', () => {
      if (bot.isTransferring) {
        console.log(`${bot.username} end event during transfer, ignoring`);
        return;
      }

      if (bot.manualDisconnect) {
        console.log(`${bot.username} disconnected (manual)`);
        return;
      }

      console.log(`${bot.username} disconnected`);
      bots[botIndex] = null;
      io.emit('guiClose', { botIndex });
      io.emit('botStatuses', getBotStatuses());

      // Auto-reconnect on unexpected disconnect
      const reconnectDelay = 10000 + (botIndex * 2000);
      console.log(`${email} will reconnect in ${reconnectDelay / 1000}s`);
      setTimeout(async () => {
        if (bots[botIndex]) return; // slot taken by something else
        console.log(`Reconnecting ${email}...`);
        try {
          const newBot = await createBot(email, config.server, botIndex);
          bots[botIndex] = newBot;
          io.emit('botStatuses', getBotStatuses());
        } catch (err) {
          console.error(`Failed to reconnect ${email}`);
        }
      }, reconnectDelay);
    });
  });
}

// --- Helpers ---

function getBotStatuses() {
  const statuses = bots.map((bot, i) => {
    if (!bot) return null;
    return {
      index: i,
      connected: true,
      username: bot.username || bot.accountEmail,
      email: bot.accountEmail,
      health: bot.health,
      food: bot.food,
      position: bot.entity ? {
        x: Math.floor(bot.entity.position.x),
        y: Math.floor(bot.entity.position.y),
        z: Math.floor(bot.entity.position.z)
      } : null,
      hasWindow: !!bot.currentWindow,
      hasScript: activeScripts.has(i) && activeScripts.get(i).running
    };
  }).filter(Boolean);

  // Include manually disconnected bots (reconnectable from dashboard)
  for (const email of manualDisconnects) {
    if (!bots.find(b => b && b.accountEmail === email)) {
      statuses.push({ connected: false, email, username: email, reconnectable: true });
    }
  }

  return statuses;
}

function getScriptList() {
  if (!fs.existsSync(scriptsDir)) return [];
  return fs.readdirSync(scriptsDir).filter(f => f.endsWith('.txt'));
}

function sendBotGui(botIndex) {
  const bot = bots[botIndex];
  if (!bot || !bot.currentWindow) return;

  const window = bot.currentWindow;
  const containerEnd = window.inventoryStart || window.slots.length;
  const slots = [];

  for (let i = 0; i < containerEnd; i++) {
    const item = window.slots[i];
    slots.push(item ? {
      slot: i,
      name: item.displayName || item.name,
      count: item.count
    } : { slot: i, name: null, count: 0 });
  }

  let title = window.title || 'Container';
  try {
    if (typeof title === 'string' && title.startsWith('{')) {
      const parsed = JSON.parse(title);
      title = parsed.text || parsed.translate || title;
    }
  } catch (e) {}

  io.emit('guiOpen', { botIndex, title, slots, containerEnd });
}

// --- Script Runner ---

const activeScripts = new Map();

class ScriptRunner {
  constructor(bot, botIndex, scriptText) {
    this.bot = bot;
    this.botIndex = botIndex;
    this.lines = scriptText.split('\n');
    this.running = false;
    this.currentLine = 0;
    this.loopIteration = 0;
    // Parse loop total from script
    const loopLine = this.lines.find(l => l.trim().match(/^loop\s+\d+/i));
    this.loopTotal = loopLine ? parseInt(loopLine.trim().split(/\s+/)[1]) : null;
    this._cleanup = null;
    this._disconnectHandler = null;
  }

  log(msg) {
    _log(`[Script:${this.bot.username}] ${msg}`);
    io.emit('log', { text: `[Script:${this.bot.username}] ${msg}`, type: 'info', botIndex: this.botIndex });
  }

  async execute() {
    this.running = true;
    this.log('Started');
    io.emit('scriptStatus', { botIndex: this.botIndex, running: true, line: 0, loop: this.loopIteration, loopTotal: this.loopTotal });

    this._disconnectHandler = () => {
      if (this.bot.isTransferring) {
        this.log('Bot transferring servers, pausing script...');
        return;
      }
      this.log('Bot disconnected, stopping script');
      this.stop();
    };
    this.bot.on('end', this._disconnectHandler);

    try {
      while (this.running) {
        if (this.bot.isTransferring) {
          this.log('Waiting for transfer to complete...');
          await this._waitForTransfer();
          this.log('Transfer complete, resuming script');
        }

        if (this.currentLine >= this.lines.length) break;

        let line = this.lines[this.currentLine].trim();
        const lineNum = this.currentLine;
        this.currentLine++;

        if (!line || line.startsWith('#')) continue;

        // Script variables
        line = line.replace(/\{username\}/gi, this.bot.username || '');
        line = line.replace(/\{health\}/gi, String(Math.round(this.bot.health || 0)));
        line = line.replace(/\{x\}/gi, String(Math.floor(this.bot.entity?.position?.x || 0)));
        line = line.replace(/\{y\}/gi, String(Math.floor(this.bot.entity?.position?.y || 0)));
        line = line.replace(/\{z\}/gi, String(Math.floor(this.bot.entity?.position?.z || 0)));

        const parts = line.split(/\s+/);
        const cmd = parts[0].toLowerCase();
        const args = parts.slice(1);

        io.emit('scriptStatus', { botIndex: this.botIndex, running: true, line: lineNum, loop: this.loopIteration, loopTotal: this.loopTotal });

        switch (cmd) {
          case 'cmd': {
            let command = args.join(' ');
            if (!command.startsWith('/')) command = '/' + command;
            this.log(command);
            this.bot.chat(command);
            break;
          }
          case 'say': {
            const msg = args.join(' ');
            this.log(`say: ${msg}`);
            this.bot.chat(msg);
            break;
          }
          case 'click': {
            const slot = parseInt(args[0]);
            if (isNaN(slot)) { this.log('Invalid slot number'); break; }
            if (!this.bot.currentWindow) { this.log('No GUI open, skipping click'); break; }
            try {
              await this.bot.clickWindow(slot, 0, 0);
              const item = this.bot.currentWindow?.slots?.[slot];
              this.log(`Clicked slot ${slot}${item ? ': ' + (item.displayName || item.name) : ''}`);
              setTimeout(() => sendBotGui(this.botIndex), 200);
            } catch (e) {
              this.log(`Click failed: ${e.message}`);
            }
            break;
          }
          case 'close':
          case 'closegui': {
            if (this.bot.currentWindow) {
              this.bot.closeWindow(this.bot.currentWindow);
              this.log('Closed GUI');
            }
            break;
          }
          case 'wait': {
            const ms = parseInt(args[0]) || 1000;
            this.log(`Waiting ${ms}ms`);
            await this._delay(ms);
            break;
          }
          case 'waitgui': {
            const timeout = parseInt(args[0]) || 10000;
            if (this.bot.currentWindow) {
              this.log('GUI already open');
            } else {
              this.log(`Waiting for GUI (${timeout}ms timeout)`);
              await this._waitForEvent('windowOpen', timeout);
            }
            break;
          }
          case 'waitclose': {
            const timeout = parseInt(args[0]) || 10000;
            if (!this.bot.currentWindow) {
              this.log('GUI already closed');
            } else {
              this.log(`Waiting for GUI close (${timeout}ms timeout)`);
              await this._waitForEvent('windowClose', timeout);
            }
            break;
          }
          case 'loop': {
            const count = parseInt(args[0]);
            this.loopIteration++;
            if (!isNaN(count) && this.loopIteration >= count) {
              this.log(`Loop done (${count} runs)`);
              this.running = false;
              break;
            }
            this.log(`Loop restart${!isNaN(count) ? ` (${this.loopIteration}/${count})` : ''}`);
            this.currentLine = 0;
            break;
          }
          case 'ifgui': {
            if (!this.bot.currentWindow) {
              this.log('ifgui: no GUI open, skipping next');
              this.currentLine++;
            }
            break;
          }
          case 'ifnogui': {
            if (this.bot.currentWindow) {
              this.log('ifnogui: GUI is open, skipping next');
              this.currentLine++;
            }
            break;
          }
          case 'ifhp': {
            const op = args[0];
            const val = parseFloat(args[1]);
            const hp = this.bot.health || 0;
            let pass = false;
            if (op === '>' || op === 'gt') pass = hp > val;
            else if (op === '<' || op === 'lt') pass = hp < val;
            else if (op === '>=' || op === 'gte') pass = hp >= val;
            else if (op === '<=' || op === 'lte') pass = hp <= val;
            else if (op === '==' || op === '=' || op === 'eq') pass = hp === val;
            if (!pass) {
              this.log(`ifhp: ${hp} ${op} ${val} is false, skipping next`);
              this.currentLine++;
            }
            break;
          }
          default: {
            const registered = commands.get(cmd);
            if (registered) {
              this.log(`> ${line}`);
              registered.execute([this.bot], args);
            } else {
              this.log(`Unknown: ${line}`);
            }
          }
        }

        if (!this.running) break;
      }
    } catch (e) {
      this.log(`Error: ${e.message}`);
    }

    this.running = false;
    this.bot.removeListener('end', this._disconnectHandler);
    activeScripts.delete(this.botIndex);
    this.log('Stopped');
    io.emit('scriptStatus', { botIndex: this.botIndex, running: false, loop: this.loopIteration, loopTotal: this.loopTotal });
  }

  _delay(ms) {
    return new Promise(resolve => {
      const timer = setTimeout(resolve, ms);
      this._cleanup = () => { clearTimeout(timer); resolve(); };
    });
  }

  _waitForTransfer(timeout) {
    const ms = timeout || 30000;
    return new Promise(resolve => {
      if (!this.bot.isTransferring) { resolve(); return; }
      const done = () => {
        clearTimeout(timer);
        this.bot.removeListener('transferComplete', handler);
        this._cleanup = null;
        resolve();
      };
      const timer = setTimeout(() => {
        this.log('Transfer wait timed out');
        done();
      }, ms);
      const handler = () => done();
      this.bot.once('transferComplete', handler);
      this._cleanup = done;
    });
  }

  _waitForEvent(eventName, timeout) {
    return new Promise(resolve => {
      const done = () => {
        clearTimeout(timer);
        this.bot.removeListener(eventName, handler);
        this._cleanup = null;
        resolve();
      };
      const timer = setTimeout(() => {
        this.log(`${eventName} timed out`);
        done();
      }, timeout);
      const handler = () => done();
      this.bot.once(eventName, handler);
      this._cleanup = done;
    });
  }

  stop() {
    this.running = false;
    if (this._cleanup) { this._cleanup(); this._cleanup = null; }
  }
}

// --- Connection Manager ---

let isConnecting = false;

async function connectAccounts(emails) {
  if (isConnecting) {
    console.log('Already connecting accounts, please wait...');
    return;
  }
  isConnecting = true;
  const loginDelay = config.server.loginDelay || 5000;

  io.emit('connectingStatus', { connecting: true, total: emails.length, current: 0 });

  for (let i = 0; i < emails.length; i++) {
    const email = emails[i];

    io.emit('connectingStatus', { connecting: true, total: emails.length, current: i + 1, email });

    // Skip if already connected
    const existing = bots.findIndex(b => b && b.accountEmail === email);
    if (existing !== -1) {
      console.log(`${email} already connected`);
      continue;
    }

    // Find first free slot or append
    let slot = bots.indexOf(null);
    if (slot === -1) slot = bots.length;

    try {
      const bot = await createBot(email, config.server, slot);
      bots[slot] = bot;
      manualDisconnects.delete(email);
      io.emit('botStatuses', getBotStatuses());
    } catch (err) {
      console.error(`Failed to connect ${email}: ${err.message}`);
      bots[slot] = null;
    }

    if (i < emails.length - 1) {
      await new Promise(r => setTimeout(r, loginDelay));
    }
  }

  isConnecting = false;
  io.emit('connectingStatus', { connecting: false });
  io.emit('botStatuses', getBotStatuses());
  console.log(`Done. ${bots.filter(b => b).length} bot(s) connected.`);
}

function disconnectBot(index) {
  const bot = bots[index];
  if (!bot) return;

  // Stop any scripts
  if (activeScripts.has(index)) {
    activeScripts.get(index).stop();
  }

  bot.manualDisconnect = true;
  manualDisconnects.add(bot.accountEmail);
  const name = bot.username || bot.accountEmail;
  try { bot.quit(); } catch (e) {}
  bots[index] = null;
  io.emit('guiClose', { botIndex: index });
  io.emit('botStatuses', getBotStatuses());
  console.log(`${name} disconnected (manual)`);
}

function disconnectAll() {
  for (let i = 0; i < bots.length; i++) {
    if (bots[i]) disconnectBot(i);
  }
  bots.length = 0;
  manualDisconnects.clear();
  io.emit('botStatuses', getBotStatuses());
}

// --- Socket.IO ---

io.on('connection', (socket) => {
  // Send current state
  socket.emit('config', { accounts: config.accounts, server: config.server });
  socket.emit('botStatuses', getBotStatuses());

  bots.forEach((bot, i) => {
    if (bot && bot.currentWindow) sendBotGui(i);
  });

  // --- Account & Server Management ---

  socket.on('addAccount', ({ email }) => {
    email = (email || '').trim().toLowerCase();
    if (!email || config.accounts.includes(email)) return;
    config.accounts.push(email);
    saveConfig();
    io.emit('config', { accounts: config.accounts, server: config.server });
    console.log(`Account added: ${email}`);
  });

  socket.on('removeAccount', ({ email }) => {
    const idx = config.accounts.indexOf(email);
    if (idx === -1) return;
    // Disconnect if connected
    const botIdx = bots.findIndex(b => b && b.accountEmail === email);
    if (botIdx !== -1) disconnectBot(botIdx);
    config.accounts.splice(idx, 1);
    saveConfig();
    io.emit('config', { accounts: config.accounts, server: config.server });
    console.log(`Account removed: ${email}`);
  });

  socket.on('updateServer', (data) => {
    if (data.host !== undefined) config.server.host = data.host;
    if (data.port !== undefined) config.server.port = parseInt(data.port) || 25565;
    if (data.version !== undefined) config.server.version = data.version || undefined;
    if (data.loginDelay !== undefined) config.server.loginDelay = parseInt(data.loginDelay) || 5000;
    saveConfig();
    io.emit('config', { accounts: config.accounts, server: config.server });
  });

  // --- Connect / Disconnect ---

  socket.on('connectAccounts', ({ emails }) => {
    if (!emails || emails.length === 0) return;
    connectAccounts(emails);
  });

  socket.on('disconnectBot', ({ index }) => {
    disconnectBot(index);
  });

  socket.on('disconnectAll', () => {
    disconnectAll();
  });

  socket.on('reconnectBot', ({ email }) => {
    if (!email) return;
    manualDisconnects.delete(email);
    connectAccounts([email]);
  });

  // --- Existing bot control events ---

  socket.on('requestGui', ({ botIndices }) => {
    let anyOpen = false;
    for (const idx of botIndices) {
      const bot = bots[idx];
      if (bot && bot.currentWindow) {
        sendBotGui(idx);
        anyOpen = true;
      } else if (bot) {
        console.log(`${bot.username} has no GUI open`);
      }
    }
    if (!anyOpen) {
      console.log('None of the selected bots have a GUI open');
    }
  });

  socket.on('command', ({ botIndices, command, args }) => {
    const selectedBots = [];
    if (botIndices === 'all') {
      selectedBots.push(...bots.filter(b => b !== null));
    } else {
      for (const idx of botIndices) {
        if (idx >= 0 && idx < bots.length && bots[idx] !== null) {
          selectedBots.push(bots[idx]);
        }
      }
    }
    if (selectedBots.length === 0) {
      console.log('No valid bots selected');
      return;
    }
    const cmd = commands.get(command);
    if (cmd) {
      cmd.execute(selectedBots, args || []);
    } else {
      console.log(`Unknown command: ${command}`);
    }
  });

  socket.on('clickSlot', async ({ botIndex, slot }) => {
    const bot = bots[botIndex];
    if (!bot || !bot.currentWindow) {
      console.log(`Bot ${botIndex + 1} has no GUI open`);
      return;
    }
    try {
      await bot.clickWindow(slot, 0, 0);
      const item = bot.currentWindow?.slots?.[slot];
      if (item) {
        console.log(`${bot.username} clicked slot ${slot}: ${item.displayName || item.name} x${item.count}`);
      } else {
        console.log(`${bot.username} clicked slot ${slot}: (empty)`);
      }
      setTimeout(() => {
        if (bots[botIndex] && bots[botIndex].currentWindow) {
          sendBotGui(botIndex);
        }
      }, 200);
    } catch (err) {
      console.log(`${bot.username} failed to click slot ${slot}: ${err.message}`);
    }
  });

  socket.on('closeGui', ({ botIndex }) => {
    const bot = bots[botIndex];
    if (bot && bot.currentWindow) {
      bot.closeWindow(bot.currentWindow);
      console.log(`${bot.username} closed GUI`);
    }
  });

  // --- Script events ---

  socket.emit('scriptList', getScriptList());
  activeScripts.forEach((runner, botIndex) => {
    socket.emit('scriptStatus', { botIndex, running: runner.running, line: runner.currentLine, loop: runner.loopIteration, loopTotal: runner.loopTotal });
  });

  socket.on('runScript', ({ script, botIndices }) => {
    for (const idx of botIndices) {
      const bot = bots[idx];
      if (!bot) { console.log(`Bot ${idx + 1} not connected`); continue; }
      if (activeScripts.has(idx)) {
        activeScripts.get(idx).stop();
      }
      const runner = new ScriptRunner(bot, idx, script);
      activeScripts.set(idx, runner);
      runner.execute();
    }
  });

  socket.on('stopScript', ({ botIndices }) => {
    const indices = botIndices === 'all'
      ? Array.from(activeScripts.keys())
      : botIndices;
    for (const idx of indices) {
      if (activeScripts.has(idx)) {
        activeScripts.get(idx).stop();
      }
    }
  });

  socket.on('saveScript', ({ name, content }) => {
    const safeName = name.replace(/[^a-zA-Z0-9_-]/g, '_');
    fs.writeFileSync(path.join(scriptsDir, safeName + '.txt'), content, 'utf8');
    console.log(`Script saved: ${safeName}`);
    io.emit('scriptList', getScriptList());
  });

  socket.on('loadScript', ({ name }) => {
    const filePath = path.join(scriptsDir, name);
    if (fs.existsSync(filePath)) {
      const content = fs.readFileSync(filePath, 'utf8');
      socket.emit('scriptContent', { name, content });
    }
  });

  socket.on('deleteScript', ({ name }) => {
    const filePath = path.join(scriptsDir, name);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      console.log(`Script deleted: ${name}`);
      io.emit('scriptList', getScriptList());
    }
  });

  socket.on('listScripts', () => {
    socket.emit('scriptList', getScriptList());
  });

  socket.on('tabComplete', async ({ text, botIndex }) => {
    // Use first selected bot, or specific one
    let bot = null;
    if (botIndex !== undefined && bots[botIndex]) {
      bot = bots[botIndex];
    } else {
      bot = bots.find(b => b !== null);
    }
    if (!bot) { socket.emit('tabCompleteResult', { matches: [] }); return; }
    try {
      const raw = await bot.tabComplete(text);
      const matches = (raw || []).map(m => typeof m === 'string' ? m : (m.match || m.tooltip || String(m)));
      socket.emit('tabCompleteResult', { matches });
    } catch (e) {
      socket.emit('tabCompleteResult', { matches: [] });
    }
  });

  socket.on('refreshStatus', () => {
    socket.emit('botStatuses', getBotStatuses());
  });
});

// Periodic status updates
setInterval(() => {
  io.emit('botStatuses', getBotStatuses());
}, 3000);

// --- Main ---

const PORT = process.env.PORT || 3000;

async function main() {
  server.listen(PORT, () => {
    _log(`\n  Dashboard running at http://localhost:${PORT}\n`);
  });
  _log(`${config.accounts.length} saved account(s) loaded`);
  _log('Waiting for connections from dashboard...');
}

main();
