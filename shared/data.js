// 共享数据：属性、元素、技能池、平衡规则。服务端和浏览器共用。

export const BUDGET = 100;          // 总点数
export const STAT_MIN = 1;
export const STAT_MAX = 10;
export const MAX_ACTIVE = 4;
export const MAX_PASSIVE = 2;
export const PASSIVE_LABEL = '锁定技';

// 属性：权重用于计算花费，派生用于战斗数值
export const STATS = [
  { id: 'hp',     name: '体力', weight: 1.0, desc: '生命上限' },
  { id: 'atk',    name: '攻击', weight: 2.0, desc: '伤害倍率' },
  { id: 'def',    name: '防御', weight: 1.5, desc: '减伤' },
  { id: 'spd',    name: '速度', weight: 2.0, desc: '移动与出手' },
  { id: 'crit',   name: '暴击', weight: 3.0, desc: '暴击率与暴伤' },
  { id: 'energy', name: '能量', weight: 1.5, desc: '技能资源' },
];

export const ELEMENTS = {
  fire:    { name: '火', color: '#ff6b4a', desc: '攻击 +6%', mods: { atk: 1.06 } },
  water:   { name: '水', color: '#4aa8ff', desc: '能量 +8%', mods: { energy: 1.08 } },
  wind:    { name: '风', color: '#5fe0a0', desc: '速度 +6%', mods: { spd: 1.06 } },
  thunder: { name: '雷', color: '#ffe066', desc: '暴击 +5%', mods: { crit: 0.05 } },
  earth:   { name: '土', color: '#c9a06a', desc: '生命 +6%', mods: { hp: 1.06 } },
  light:   { name: '光', color: '#fff2b0', desc: '回复 +20%', mods: { heal: 1.2 } },
  dark:    { name: '暗', color: '#b47aff', desc: '吸血 +5%', mods: { lifesteal: 0.05 } },
};

// 技能池。kind: projectile | melee | aoe | dash | heal | shield | buff | control
// 数值按 power × 攻击 结算；cd 秒；energy 消耗；card 为卡牌模式参数
export const SKILLS = [
  // ---------- 主动 ----------
  { id: 'flame_shot', name: '烈焰弹', element: 'fire', type: 'active', cost: 8, cd: 2.4, energy: 14,
    kind: 'projectile', power: 1.15, range: 640, speed: 560, radius: 16, color: '#ff6b4a',
    tags: ['爆发', '远程'], desc: '射出火球，命中造成伤害并点燃。',
    card: { cost: 1, dmg: 1.0, text: '造成 1 点火焰伤害' } },
  { id: 'ice_arrow', name: '寒冰箭', element: 'water', type: 'active', cost: 7, cd: 2.2, energy: 12,
    kind: 'projectile', power: 0.85, range: 700, speed: 620, radius: 14, color: '#4aa8ff',
    cc: { type: 'slow', factor: 0.45, duration: 1.8 },
    tags: ['控制', '远程'], desc: '命中减速 45%，持续 1.8 秒。',
    card: { cost: 1, dmg: 0.8, cc: 'slow', text: '造成 0.8 点伤害并减速' } },
  { id: 'gale_step', name: '疾风步', element: 'wind', type: 'active', cost: 7, cd: 3.2, energy: 10,
    kind: 'dash', distance: 280, power: 0, buff: { spd: 1.35, duration: 1.6 },
    tags: ['机动', '增益'], desc: '瞬步位移，短暂提速 35%。',
    card: { cost: 0, text: '摸一张牌并提升速度' } },
  { id: 'thunder_palm', name: '雷霆掌', element: 'thunder', type: 'active', cost: 9, cd: 3.8, energy: 18,
    kind: 'melee', power: 1.55, range: 96, arc: 1.4,
    cc: { type: 'stun', duration: 0.55 }, color: '#ffe066',
    tags: ['爆发', '控制'], desc: '近身重击，击晕 0.55 秒。',
    card: { cost: 2, dmg: 1.6, cc: 'stun', text: '造成 1.6 点伤害并眩晕' } },
  { id: 'stone_shield', name: '岩盾', element: 'earth', type: 'active', cost: 6, cd: 7.5, energy: 12,
    kind: 'shield', shield: 260, duration: 4,
    tags: ['生存'], desc: '获得 260 点护盾，持续 4 秒。',
    card: { cost: 1, shield: 2, text: '获得 2 点护盾' } },
  { id: 'heal_light', name: '治愈之光', element: 'light', type: 'active', cost: 6, cd: 8.5, energy: 16,
    kind: 'heal', heal: 0.16, radius: 200, color: '#fff2b0',
    tags: ['续航', '团队'], desc: '回复自身及周围队友 16% 生命。',
    card: { cost: 1, heal: 0.6, text: '回复生命' } },
  { id: 'shadow_strike', name: '暗影突袭', element: 'dark', type: 'active', cost: 9, cd: 4.6, energy: 16,
    kind: 'dash', distance: 240, power: 1.3, radius: 90, color: '#b47aff',
    tags: ['爆发', '机动'], desc: '突进并斩击沿途敌人。',
    card: { cost: 2, dmg: 1.3, text: '造成 1.3 点伤害' } },
  { id: 'whirlwind', name: '旋风斩', element: 'wind', type: 'active', cost: 8, cd: 3.4, energy: 14,
    kind: 'aoe', power: 1.0, radius: 130, selfCenter: true,
    tags: ['范围'], desc: '以自身为中心旋转斩击。',
    card: { cost: 1, dmg: 0.9, text: '对目标造成 0.9 点伤害' } },
  { id: 'meteor', name: '陨石术', element: 'fire', type: 'active', cost: 10, cd: 6.5, energy: 26,
    kind: 'aoe', power: 1.9, radius: 150, range: 520, delay: 0.6, color: '#ff8c42',
    tags: ['爆发', '范围'], desc: '召唤陨石，延迟 0.6 秒落地。',
    card: { cost: 2, dmg: 1.8, text: '造成 1.8 点伤害' } },
  { id: 'water_ring', name: '水龙卷', element: 'water', type: 'active', cost: 8, cd: 5, energy: 18,
    kind: 'aoe', power: 0.9, radius: 140, range: 460, cc: { type: 'slow', factor: 0.5, duration: 2.2 },
    color: '#4aa8ff', tags: ['控制', '范围'], desc: '范围减速 50%。',
    card: { cost: 1, dmg: 0.8, cc: 'slow', text: '造成 0.8 点伤害并减速' } },
  { id: 'thunder_chain', name: '雷电链', element: 'thunder', type: 'active', cost: 9, cd: 4.4, energy: 18,
    kind: 'chain', power: 1.0, range: 460, chains: 2, color: '#ffe066',
    tags: ['范围', '爆发'], desc: '闪电在两名敌人之间弹跳。',
    card: { cost: 2, dmg: 1.2, text: '造成 1.2 点伤害' } },
  { id: 'iron_body', name: '金刚不坏', element: 'earth', type: 'active', cost: 7, cd: 9, energy: 14,
    kind: 'buff', buff: { def: 1.6, duration: 3.5 },
    tags: ['生存', '增益'], desc: '防御提升 60%，持续 3.5 秒。',
    card: { cost: 1, shield: 1, text: '获得 1 点护盾' } },
  { id: 'multi_slash', name: '疾影连击', element: 'dark', type: 'active', cost: 8, cd: 4, energy: 15,
    kind: 'melee', power: 0.55, hits: 3, range: 110, arc: 1.6, color: '#b47aff',
    tags: ['爆发', '近战'], desc: '三段连斩，每段 0.55 倍。',
    card: { cost: 2, dmg: 1.4, text: '造成 1.4 点伤害' } },
  { id: 'roll', name: '闪避翻滚', element: 'wind', type: 'active', cost: 5, cd: 2.8, energy: 8,
    kind: 'dash', distance: 200, invuln: 0.35,
    tags: ['机动', '生存'], desc: '翻滚并短暂无敌。',
    card: { cost: 0, text: '抽一张牌' } },
  { id: 'light_burst', name: '光爆', element: 'light', type: 'active', cost: 9, cd: 6, energy: 20,
    kind: 'aoe', power: 1.4, radius: 170, selfCenter: true, heal: 0.05, color: '#fff2b0',
    tags: ['范围', '续航'], desc: '爆发圣光，同时回复少量生命。',
    card: { cost: 2, dmg: 1.4, text: '造成 1.4 点伤害并回复 1 点' } },
  { id: 'snipe', name: '狙击箭', element: 'wind', type: 'active', cost: 8, cd: 5, energy: 15,
    kind: 'projectile', power: 1.7, range: 900, speed: 1100, radius: 10, pierce: true, color: '#5fe0a0',
    tags: ['爆发', '远程'], desc: '贯穿弹道，射程极远。',
    card: { cost: 2, dmg: 1.5, text: '造成 1.5 点伤害' } },

  // ---------- 被动 ----------
  { id: 'p_wall', name: '铁壁', element: 'earth', type: 'passive', cost: 5, tags: ['生存'],
    passive: { def: 1.15 }, desc: '防御 +15%。', card: { text: '被动：防御 +15%' } },
  { id: 'p_swift', name: '疾风', element: 'wind', type: 'passive', cost: 5, tags: ['机动'],
    passive: { spd: 1.12 }, desc: '速度 +12%。', card: { text: '被动：速度 +12%' } },
  { id: 'p_vamp', name: '嗜血', element: 'dark', type: 'passive', cost: 7, tags: ['续航'],
    passive: { lifesteal: 0.15 }, desc: '造成伤害的 15% 转化为生命。', card: { text: '被动：吸血 15%' } },
  { id: 'p_rage', name: '暴怒', element: 'fire', type: 'passive', cost: 6, tags: ['爆发'],
    passive: { critDmg: 0.4 }, desc: '暴击伤害 +40%。', card: { text: '被动：暴伤 +40%' } },
  { id: 'p_regen', name: '回春', element: 'light', type: 'passive', cost: 6, tags: ['续航'],
    passive: { regen: 0.015 }, desc: '每秒回复 1.5% 生命。', card: { text: '被动：每回合回复生命' } },
  { id: 'p_tough', name: '坚韧', element: 'earth', type: 'passive', cost: 5, tags: ['生存'],
    passive: { hp: 1.12 }, desc: '生命上限 +12%。', card: { text: '锁定技：体力上限提高' } },
  { id: 'p_guard', name: '铁卫', element: 'earth', type: 'passive', cost: 6, tags: ['生存'],
    passive: { guard: 1 }, desc: '锁定技：每回合首次受到的伤害 -1。',
    card: { text: '锁定技：每回合首次受到的伤害 -1' } },
  { id: 'p_scheme', name: '谋略', element: 'light', type: 'passive', cost: 6, tags: ['谋略'],
    passive: { scheme: 1 }, desc: '锁定技：使用锦囊牌后摸 1 张。',
    card: { text: '锁定技：使用锦囊后摸 1 张' } },
  { id: 'p_swiftcard', name: '韬略', element: 'wind', type: 'passive', cost: 6, tags: ['谋略'],
    passive: { swiftcard: 1 }, desc: '锁定技：摸牌阶段多摸 1 张。',
    card: { text: '锁定技：摸牌阶段多摸 1 张' } },
  { id: 'p_hawk', name: '鹰视', element: 'thunder', type: 'passive', cost: 6, tags: ['爆发'],
    passive: { hawk: 1 }, desc: '锁定技：出【伐】时有 30% 概率伤害 +1。',
    card: { text: '锁定技：出【伐】30% 伤害 +1' } },
];

export const SKILL_MAP = Object.fromEntries(SKILLS.map(s => [s.id, s]));


// ---------- 战国武将（预设角色）----------
export const STATES = {
  秦: { color: '#d8dee9', desc: '虎狼之师' },
  楚: { color: '#ff6b6b', desc: '地广人众' },
  齐: { color: '#a98bff', desc: '富甲东方' },
  赵: { color: '#5aa8ff', desc: '胡服骑射' },
  魏: { color: '#5fe0a0', desc: '魏武卒' },
  韩: { color: '#ffe066', desc: '劲弩之邦' },
  燕: { color: '#8fd3ff', desc: '苦寒之地' },
};

// 战国七雄克制链：秦→楚→齐→赵→魏→韩→燕→秦
export const COUNTERS = { 秦: '楚', 楚: '齐', 齐: '赵', 赵: '魏', 魏: '韩', 韩: '燕', 燕: '秦' };
export function countersOf(a, b) { return COUNTERS[a] === b; }

export const HEROES = [
  { id: 'baiqi', name: '白起', state: '秦', title: '杀神', element: 'earth',
    stats: { hp: 7, atk: 9, def: 5, spd: 5, crit: 5, energy: 4 },
    skills: ['multi_slash', 'thunder_palm', 'whirlwind', 'p_rage'],
    desc: '长平一战，坑卒四十万。攻高血厚，正面碾压。' },
  { id: 'lianpo', name: '廉颇', state: '赵', title: '老将', element: 'earth',
    stats: { hp: 9, atk: 5, def: 9, spd: 4, crit: 4, energy: 5 },
    skills: ['stone_shield', 'iron_body', 'p_wall', 'p_tough'],
    desc: '负荆请罪的老将，皮糙肉厚，扛得住一切。' },
  { id: 'jingke', name: '荆轲', state: '燕', title: '刺客', element: 'dark',
    stats: { hp: 5, atk: 8, def: 3, spd: 9, crit: 7, energy: 4 },
    skills: ['shadow_strike', 'roll', 'multi_slash', 'p_vamp'],
    desc: '图穷匕见。身法极快，一套下去能把人打死。' },
  { id: 'sunbin', name: '孙膑', state: '齐', title: '军师', element: 'wind',
    stats: { hp: 6, atk: 5, def: 6, spd: 7, crit: 5, energy: 7 },
    skills: ['ice_arrow', 'water_ring', 'gale_step', 'p_swift'],
    desc: '围魏救赵。控场为主，把人溜到死。' },
  { id: 'shangyang', name: '商鞅', state: '秦', title: '变法者', element: 'thunder',
    stats: { hp: 7, atk: 6, def: 7, spd: 5, crit: 5, energy: 6 },
    skills: ['iron_body', 'light_burst', 'p_regen', 'p_wall'],
    desc: '变法强秦，越打越硬，能耗到最后。' },
  { id: 'suqin', name: '苏秦', state: '魏', title: '纵横家', element: 'light',
    stats: { hp: 6, atk: 5, def: 5, spd: 7, crit: 6, energy: 8 },
    skills: ['gale_step', 'heal_light', 'ice_arrow', 'p_swift'],
    desc: '佩六国相印。又能奶又能跑，最难杀。' },
  { id: 'quyuan', name: '屈原', state: '楚', title: '诗魂', element: 'water',
    stats: { hp: 7, atk: 5, def: 6, spd: 6, crit: 5, energy: 8 },
    skills: ['heal_light', 'light_burst', 'water_ring', 'p_regen'],
    desc: '路漫漫其修远兮。奶量惊人，越打越精神。' },
  { id: 'tiandan', name: '田单', state: '齐', title: '火牛将', element: 'fire',
    stats: { hp: 6, atk: 7, def: 6, spd: 6, crit: 6, energy: 5 },
    skills: ['meteor', 'flame_shot', 'whirlwind', 'p_rage'],
    desc: '火牛破燕。范围爆发，一群人挤在一起就完了。' },
  { id: 'zhaokuo', name: '赵括', state: '赵', title: '纸上谈兵', element: 'fire',
    stats: { hp: 6, atk: 9, def: 3, spd: 6, crit: 6, energy: 5 },
    skills: ['multi_slash', 'snipe', 'p_rage'],
    desc: '纸上谈兵，实战挨打。伤害高得离谱，也脆得离谱。' },
  { id: 'yueyi', name: '乐毅', state: '燕', title: '上将军', element: 'wind',
    stats: { hp: 6, atk: 7, def: 6, spd: 7, crit: 6, energy: 6 },
    skills: ['gale_step', 'whirlwind', 'snipe', 'p_swift'],
    desc: '连下齐七十余城。攻守兼备，节奏压制。' },
  { id: 'wuqi', name: '吴起', state: '楚', title: '兵家', element: 'earth',
    stats: { hp: 7, atk: 7, def: 7, spd: 6, crit: 5, energy: 5 },
    skills: ['multi_slash', 'stone_shield', 'thunder_palm', 'p_guard'],
    desc: '楚国变法者。正面硬刚，越打越稳。' },
  { id: 'mengchang', name: '孟尝君', state: '齐', title: '养士三千', element: 'light',
    stats: { hp: 6, atk: 5, def: 6, spd: 6, crit: 5, energy: 8 },
    skills: ['heal_light', 'gale_step', 'ice_arrow', 'p_scheme'],
    desc: '鸡鸣狗盗皆门下客。靠锦囊和门客磨死对手。' },
  { id: 'linxiangru', name: '蔺相如', state: '赵', title: '完璧', element: 'light',
    stats: { hp: 6, atk: 4, def: 8, spd: 6, crit: 4, energy: 7 },
    skills: ['stone_shield', 'heal_light', 'iron_body', 'p_guard'],
    desc: '完璧归赵的使臣。极难杀死，耗到最后。' },
  { id: 'baoyuan', name: '平原君', state: '赵', title: '战国四公子', element: 'water',
    stats: { hp: 7, atk: 6, def: 6, spd: 6, crit: 5, energy: 7 },
    skills: ['water_ring', 'heal_light', 'light_burst', 'p_regen'],
    desc: '毛遂自荐的主人。辅助型，控场回血兼顾。' },
  { id: 'kuangzhang', name: '匡章', state: '齐', title: '破函谷', element: 'thunder',
    stats: { hp: 7, atk: 8, def: 5, spd: 6, crit: 6, energy: 5 },
    skills: ['thunder_chain', 'thunder_palm', 'multi_slash', 'p_hawk'],
    desc: '曾攻破函谷关。范围爆发，近身压制。' },
  { id: 'weiliao', name: '信陵君', state: '魏', title: '窃符救赵', element: 'wind',
    stats: { hp: 5, atk: 7, def: 5, spd: 8, crit: 7, energy: 6 },
    skills: ['shadow_strike', 'roll', 'multi_slash', 'p_swift'],
    desc: '窃符夺军救赵国。突进流，贴脸就打。' },
  { id: 'zhaoshe', name: '赵奢', state: '赵', title: '阏与之战', element: 'fire',
    stats: { hp: 6, atk: 7, def: 6, spd: 6, crit: 6, energy: 5 },
    skills: ['meteor', 'flame_shot', 'whirlwind', 'p_vamp'],
    desc: '狭路相逢勇者胜。越打越回血，适合硬换。' },
  { id: 'zhaoxiang', name: '秦昭襄王', state: '秦', title: '秦王', element: 'thunder',
    stats: { hp: 8, atk: 7, def: 7, spd: 5, crit: 5, energy: 6 },
    skills: ['thunder_chain', 'iron_body', 'p_tough', 'p_wall'],
    desc: '远交近攻。攻守平衡，什么局面都能打。' },
];

export function heroToChar(hero) {
  return {
    id: 'hero_' + hero.id, name: hero.name, element: hero.element,
    stats: { ...hero.stats }, skills: [...hero.skills],
    chaos: 20, bodyRatio: 1.5, state: hero.state, title: hero.title,
  };
}

// ---------- 平衡 ----------
export function statCost(stats) {
  let c = 0;
  for (const s of STATS) c += (stats[s.id] || 1) * s.weight;
  return Math.round(c);
}

// 元素亲和：同元素技能便宜 1 点，异元素贵 1 点（最低 1）
export function skillCost(skill, element) {
  let c = skill.cost;
  if (skill.element === element) c -= 1;
  else if (skill.element !== 'none') c += 1;
  return Math.max(1, c);
}

export function validateBuild(build) {
  const errs = [], warns = [];
  const stats = {};
  for (const s of STATS) {
    const v = Math.round(build.stats?.[s.id] ?? 1);
    if (v < STAT_MIN || v > STAT_MAX) errs.push(`${s.name}需在 ${STAT_MIN}-${STAT_MAX} 之间`);
    stats[s.id] = Math.max(STAT_MIN, Math.min(STAT_MAX, v));
  }
  const actives = [], passives = [];
  for (const id of build.skills || []) {
    const sk = SKILL_MAP[id];
    if (!sk) continue;
    (sk.type === 'passive' ? passives : actives).push(sk);
  }
  if (actives.length > MAX_ACTIVE) errs.push(`主动技能最多 ${MAX_ACTIVE} 个`);
  if (passives.length > MAX_PASSIVE) errs.push(`被动技能最多 ${MAX_PASSIVE} 个`);
  if (actives.length === 0) errs.push('至少带 1 个主动技能');
  if (!build.name || !build.name.trim()) errs.push('角色要有名字');

  const used = statCost(stats) + [...actives, ...passives].reduce((a, s) => a + skillCost(s, build.element), 0);
  if (used > BUDGET) errs.push(`点数超支 ${used - BUDGET} 点`);

  // 平衡提示
  const offense = (stats.atk + stats.crit) / 2;
  const survive = (stats.hp + stats.def) / 2;
  if (offense >= 8 && survive <= 3) warns.push('极端输出流：容易被秒，建议补一点体力/防御');
  if (survive >= 8 && offense <= 3) warns.push('纯坦克：伤害偏低，建议补攻击');
  if (stats.spd <= 3) warns.push('速度偏慢，远程角色会风筝你');
  if (!actives.some(s => s.kind === 'dash')) warns.push('没有位移技能，被控住很难脱身');
  if (!actives.some(s => s.cc)) warns.push('没有控制技能，留人能力弱');

  return { ok: errs.length === 0, errs, warns, used, stats, actives, passives };
}

// 根据照片气质推荐元素
export function suggestElement(avgRgb, bodyRatio) {
  const [r, g, b] = avgRgb || [128, 128, 128];
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const sat = max === 0 ? 0 : (max - min) / max;
  let el;
  if (sat < 0.15) el = max > 190 ? 'light' : 'earth';
  else if (r >= g && r >= b) el = g > b * 1.15 ? 'thunder' : 'fire';
  else if (g >= r && g >= b) el = 'wind';
  else el = r > g * 0.9 ? 'water' : 'dark';
  if (bodyRatio > 2.6 && el === 'earth') el = 'water';
  return el;
}

// 编译成战斗数值
export function compileCharacter(char) {
  const v = validateBuild(char);
  const st = v.stats;
  const el = ELEMENTS[char.element] || ELEMENTS.fire;
  const m = el.mods || {};
  const passives = v.passives.map(s => s.passive || {});
  const acc = { hp: 1, atk: 1, def: 1, spd: 1, crit: 0, energy: 1, lifesteal: 0, critDmg: 0, regen: 0 };
  for (const p of passives) {
    for (const k of Object.keys(p)) {
      if (k === 'crit' || k === 'lifesteal' || k === 'critDmg' || k === 'regen') acc[k] += p[k];
      else acc[k] *= p[k];
    }
  }
  const c = {
    id: char.id, name: char.name.trim().slice(0, 12), element: char.element,
    maxHp: Math.round((460 + st.hp * 90) * (m.hp || 1) * acc.hp),
    atk: (12 + st.atk * 3.0) * (m.atk || 1) * acc.atk,
    def: st.def * 0.03 * acc.def * (m.def || 1),
    spd: (130 + st.spd * 15) * (m.spd || 1) * acc.spd,
    crit: Math.min(0.7, 0.02 + st.crit * 0.03 + (m.crit || 0) + acc.crit),
    critDmg: 1.6 + acc.critDmg,
    maxEnergy: Math.round((40 + st.energy * 10) * (m.energy || 1)),
    energyRegen: 2.5 + st.energy * 0.9,
    lifesteal: (m.lifesteal || 0) + acc.lifesteal,
    regen: acc.regen,
    healBonus: m.heal || 1,
    stats: st,
    skills: [...v.actives, ...v.passives].map(s => ({ ...s })),
    sprite: char.sprite || char.face || null,
    avatar: char.avatar || char.sprite || null,
    bodyColor: char.bodyColor || '#3a6fd8',
    hairColor: char.hairColor || '#1b1d26',
    skinColor: char.skinColor || '#e6b98f',
    chaos: Math.max(0, Math.min(1, (char.chaos ?? 65) / 100)),
    bodyRatio: char.bodyRatio || 2.2,
    state: char.state || null,
    title: char.title || null,
  };
  return c;
}
