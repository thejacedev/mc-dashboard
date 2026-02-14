const { goals } = require('mineflayer-pathfinder');

const WEAPON_TIERS = ['netherite', 'diamond', 'iron', 'gold', 'stone', 'wood', 'wooden'];
const WEAPON_TYPES = ['sword', 'axe'];

const claimedTargets = new Set();

function findBestWeapon(bot) {
  const items = bot.inventory.items();

  for (const tier of WEAPON_TIERS) {
    for (const type of WEAPON_TYPES) {
      const weapon = items.find(item =>
        item.name.includes(tier) && item.name.includes(type)
      );
      if (weapon) return weapon;
    }
  }
  return null;
}

async function equipWeapon(bot) {
  const weapon = findBestWeapon(bot);
  if (weapon) {
    await bot.equip(weapon, 'hand');
    console.log(`${bot.username} equipped ${weapon.name}`);
  }
}

function findNearestUnclaimedMob(bot) {
  const entities = Object.values(bot.entities);
  let nearest = null;
  let nearestDist = Infinity;

  for (const entity of entities) {
    if (entity.type === 'player') continue;
    if (entity === bot.entity) continue;
    if (!entity.position) continue;
    if (claimedTargets.has(entity.id)) continue;

    // Skip if too far vertically (through floors/ceilings)
    const yDiff = Math.abs(entity.position.y - bot.entity.position.y);
    if (yDiff > 5) continue;

    const dist = bot.entity.position.distanceTo(entity.position);
    if (dist < nearestDist) {
      nearestDist = dist;
      nearest = entity;
    }
  }

  return nearest;
}

module.exports = {
  name: 'attack',
  usage: 'attack [radius]',
  execute(bots, args) {
    const wanderRadius = parseInt(args[0]) || 20;

    bots.forEach(async (bot) => {
      await equipWeapon(bot);
      bot.isAttacking = true;
      bot.currentTarget = null;

      const startPos = bot.entity.position.clone();

      const findNewTarget = () => {
        if (bot.currentTarget) {
          claimedTargets.delete(bot.currentTarget.id);
        }
        const mob = findNearestUnclaimedMob(bot);
        if (mob) {
          claimedTargets.add(mob.id);
          bot.currentTarget = mob;
          console.log(`${bot.username} targeting ${mob.name || mob.displayName || 'mob'}`);
        }
        return mob;
      };

      // Wander to a random spot when no mobs around
      const wanderToRandom = () => {
        const offsetX = (Math.random() - 0.5) * 2 * wanderRadius;
        const offsetZ = (Math.random() - 0.5) * 2 * wanderRadius;
        const x = Math.floor(startPos.x + offsetX);
        const z = Math.floor(startPos.z + offsetZ);
        const y = Math.floor(startPos.y);
        bot.pathfinder.setMovements(bot.defaultMove);
        bot.pathfinder.setGoal(new goals.GoalNear(x, y, z, 2));
      };

      const attackLoop = async () => {
        if (!bot.isAttacking) {
          if (bot.currentTarget) {
            claimedTargets.delete(bot.currentTarget.id);
            bot.currentTarget = null;
          }
          return;
        }

        // Check if current target is dead or gone
        if (bot.currentTarget) {
          const target = bot.entities[bot.currentTarget.id];
          if (!target || !target.isValid) {
            claimedTargets.delete(bot.currentTarget.id);
            bot.currentTarget = null;
          }
        }

        // Find new target if needed
        if (!bot.currentTarget) {
          if (!findNewTarget()) {
            // No mobs — wander around looking for some
            wanderToRandom();
            setTimeout(attackLoop, 1500);
            return;
          }
        }

        const target = bot.entities[bot.currentTarget.id];
        if (!target) {
          bot.currentTarget = null;
          setTimeout(attackLoop, 500);
          return;
        }

        const dist = bot.entity.position.distanceTo(target.position);
        const canSee = bot.canSee(target);

        if (dist > 3 || !canSee) {
          // Pathfind to target
          bot.pathfinder.setMovements(bot.defaultMove);
          bot.pathfinder.setGoal(new goals.GoalNear(target.position.x, target.position.y, target.position.z, 2));
        } else {
          // In range and can see - attack
          bot.attack(target);
        }

        setTimeout(attackLoop, 250);
      };

      console.log(`${bot.username} started hunting mobs (wander radius: ${wanderRadius})`);
      attackLoop();
    });
  }
};
