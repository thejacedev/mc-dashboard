const { goals } = require('mineflayer-pathfinder');

module.exports = {
  name: 'walk',
  usage: 'walk <x> <y> <z>',
  execute(bots, args) {
    if (args.length < 3) {
      console.log('Usage: walk <x> <y> <z>');
      return;
    }
    const x = parseFloat(args[0]);
    const y = parseFloat(args[1]);
    const z = parseFloat(args[2]);
    bots.forEach(bot => {
      bot.pathfinder.setMovements(bot.defaultMove);
      bot.pathfinder.setGoal(new goals.GoalBlock(x, y, z));
      console.log(`${bot.username} walking to ${x} ${y} ${z}`);
    });
  }
};
