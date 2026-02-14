module.exports = {
  name: 'stop',
  usage: 'stop',
  execute(bots, args) {
    bots.forEach(bot => {
      bot.pathfinder.setGoal(null);

      if (bot.wanderListener) {
        bot.removeListener('goal_reached', bot.wanderListener);
        bot.wanderListener = null;
        bot.isWandering = false;
      }

      bot.isAttacking = false;

      console.log(`${bot.username} stopped`);
    });
  }
};
