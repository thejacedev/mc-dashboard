module.exports = {
  name: 'click',
  usage: 'click <slot numbers...>',
  execute(bots, args) {
    if (args.length < 1) {
      console.log('Usage: click <slot numbers...>');
      console.log('Example: click 1        (click slot 1)');
      console.log('Example: click 1 3 5    (click slots 1, 3, 5 in sequence)');
      return;
    }

    const slots = args.map(a => parseInt(a)).filter(n => !isNaN(n));
    if (slots.length === 0) {
      console.log('No valid slot numbers provided');
      return;
    }

    bots.forEach(async (bot) => {
      const window = bot.currentWindow;
      if (!window) {
        console.log(`${bot.username} has no GUI open`);
        return;
      }

      console.log(`${bot.username} clicking slot(s): ${slots.join(', ')} in "${window.title || 'Inventory'}"`);

      for (const slot of slots) {
        if (slot < 0 || slot >= window.slots.length) {
          console.log(`${bot.username} slot ${slot} out of range (0-${window.slots.length - 1})`);
          continue;
        }

        try {
          await bot.clickWindow(slot, 0, 0); // left click, normal mode
          const item = window.slots[slot];
          if (item) {
            console.log(`${bot.username} clicked slot ${slot}: ${item.name} x${item.count}`);
          } else {
            console.log(`${bot.username} clicked slot ${slot}: (empty)`);
          }
        } catch (err) {
          console.log(`${bot.username} failed to click slot ${slot}: ${err.message}`);
        }

        // Small delay between clicks to avoid issues
        if (slots.length > 1) {
          await new Promise(r => setTimeout(r, 150));
        }
      }
    });
  }
};
