module.exports = {
  name: 'cmd',
  usage: 'cmd <command>',
  execute(bots, args) {
    if (args.length < 1) {
      console.log('Usage: cmd <command>');
      return;
    }
    let cmd = args.join(' ');
    if (!cmd.startsWith('/')) {
      cmd = '/' + cmd;
    }
    bots.forEach(bot => {
      bot.chat(cmd);
      console.log(`${bot.username} executed: ${cmd}`);
    });
  }
};
