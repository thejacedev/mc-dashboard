module.exports = {
  name: 'gui',
  usage: 'gui',
  execute(bots, args) {
    bots.forEach(bot => {
      const window = bot.currentWindow;
      if (!window) {
        console.log(`${bot.username} has no GUI open`);
        return;
      }

      const title = window.title ? JSON.stringify(window.title) : 'Inventory';
      console.log(`${bot.username} open GUI: ${title} (${window.slots.length} slots)`);

      // Show non-empty slots in the container portion (exclude player inventory)
      // Container slots are typically 0 to (containerSlotCount - 1)
      const containerEnd = window.inventoryStart || window.slots.length;
      let hasItems = false;

      for (let i = 0; i < containerEnd; i++) {
        const item = window.slots[i];
        if (item) {
          console.log(`  [${i}] ${item.displayName || item.name} x${item.count}`);
          hasItems = true;
        }
      }

      if (!hasItems) {
        console.log(`  (all container slots empty)`);
      }
    });
  }
};
