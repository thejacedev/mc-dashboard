module.exports = {
  name: 'say',
  usage: 'say <message>',
  execute(bots, args) {
    if (args.length < 1) {
      console.log('Usage: say <message>');
      return;
    }
    const message = args.join(' ');
    bots.forEach(bot => {
      bot.chat(message);
      console.log(`${bot.username} said: ${message}`);
    });
  }
};
