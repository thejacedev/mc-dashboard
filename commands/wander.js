const { goals } = require('mineflayer-pathfinder');

module.exports = {
  name: 'wander',
  usage: 'wander <radius>',
  execute(bots, args) {
    const radius = parseInt(args[0]) || 20;

    bots.forEach(bot => {
      const startPos = bot.entity.position.clone();

      const wander = () => {
        const offsetX = (Math.random() - 0.5) * 2 * radius;
        const offsetZ = (Math.random() - 0.5) * 2 * radius;
        const x = Math.floor(startPos.x + offsetX);
        const z = Math.floor(startPos.z + offsetZ);
        const y = Math.floor(startPos.y);

        bot.pathfinder.setMovements(bot.defaultMove);
        bot.pathfinder.setGoal(new goals.GoalNear(x, y, z, 1));
        console.log(`${bot.username} wandering to ${x} ${y} ${z}`);
      };

      // Start wandering
      wander();

      // Continue wandering when goal is reached
      const onGoalReached = () => {
        setTimeout(wander, 1000 + Math.random() * 2000);
      };

      bot.on('goal_reached', onGoalReached);

      // Store the listener so we can stop wandering later
      bot.wanderListener = onGoalReached;
      bot.isWandering = true;
    });
  }
};
