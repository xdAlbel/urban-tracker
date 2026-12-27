let cachedVersion: string | null = null;
let cachedCdn: string | null = null;
/** Numeric champion key → DDragon id (e.g. 103 → "Ahri") */
const championIdToName = new Map<number, string>();
/** Lowercased DDragon id / display aliases → numeric champion key */
const championNameToId = new Map<string, number>();
/** Summoner spell key (e.g. 4) → id (e.g. SummonerFlash) */
const spellKeyToId = new Map<number, string>();
/** SummonerFlash / flash → numeric key */
const spellIdToKey = new Map<string, number>();
const spellNameToKey = new Map<string, number>();
/** Perk / style id → relative icon path under /cdn/img/ */
const runeIconPath = new Map<number, string>();

type AbilitySlot = "P" | "Q" | "W" | "E" | "R";

type ChampionAbilityIcons = Partial<Record<AbilitySlot, string>>;

/** champion numeric id → ability image filenames (spell/passive) */
const championAbilityIcons = new Map<number, ChampionAbilityIcons>();
const championAbilityTips = new Map<number, Partial<Record<AbilitySlot, GameTip>>>();
const abilityLoadPromises = new Map<number, Promise<void>>();

export type ChampionBaseStats = {
  hp: number;
  hpperlevel: number;
  attackdamage: number;
  attackdamageperlevel: number;
  attackspeed: number;
  attackspeedperlevel: number;
  attackrange: number;
};

const championBaseStats = new Map<number, ChampionBaseStats>();

export type ItemFlatStats = {
  flatHP: number;
  flatAD: number;
  flatAP: number;
  percentAS: number;
};

const itemFlatStats = new Map<number, ItemFlatStats>();

type GameTip = { title: string; body?: string };

const spellTips = new Map<number, GameTip>();
const runeTips = new Map<number, GameTip>();
const itemTips = new Map<number, GameTip>();
/** Data Dragon gold.total per item id */
const itemGoldTotal = new Map<number, number>();
/** Item ids that are used up (potions, wards, elixirs, …) */
const consumableItemIds = new Set<number>();
/** Trinket / ward-slot items */
const trinketItemIds = new Set<number>();
/** Items tagged Boots in Data Dragon */
const bootsItemIds = new Set<number>();
/** Components that build into this item (Data Dragon `from`) */
const itemFromIds = new Map<number, number[]>();
/** Items this builds into (Data Dragon `into`) */
const itemIntoIds = new Map<number, number[]>();
/**
 * Mutually exclusive completed-item groups (unique passives / item limits).
 * An item may belong to more than one group (e.g. Frostfire = Immolate + Spellblade).
 */
const itemExclusiveGroups = new Map<number, Set<number>>();

/**
 * Hardcoded exclusive buckets (Riot itemlimit). Boots also come from Data Dragon
 * tags. Prefer completed items so Tear/Sheen starters can upgrade legally.
 */
const ITEM_EXCLUSIVE_GROUP_LIST: number[][] = [
  // Manaflow (finished tear line — not Tear itself)
  [3003, 3004, 3040, 3042, 3119, 3121],
  // Fatality (Black Cleaver shares this with LW upgrades)
  [3033, 3035, 3036, 3071, 3302, 6694],
  // Lifeline
  [3003, 3040, 3053, 3156, 6673, 6701],
  // Spellblade
  [3078, 3100, 3508, 3877, 6632, 6662, 6697],
  // Immolate
  [3068, 6664],
  // Hydra
  [3074, 3077, 3748, 6631, 6698],
  // Blight (magic pen unique)
  [3135, 3137, 3302, 4630, 8020],
  // Annul (spellshield)
  [3102, 3814, 4632],
  // Stasis
  [2420, 2421, 3157, 3191],
  // Quicksilver
  [3139, 3140],
  // Glory
  [1082, 3041],
  // Eternity
  [3803, 6657],
  // Jungle pets / smite upgrades
  [1101, 1102, 1103, 1104, 1105, 1106, 1107],
  // Support quest evolutions (completed Bounty of Worlds upgrades — omit base 3865/3866/3867)
  [3869, 3870, 3871, 3876, 3877],
];

const SUPPORT_BASE_ITEM_IDS = new Set([3865, 3866, 3867]);
const SUPPORT_UPGRADE_ITEM_IDS = new Set([3869, 3870, 3871, 3876, 3877]);

function rebuildItemExclusiveGroups(): void {
  itemExclusiveGroups.clear();
  let groupIndex = 0;
  const addGroup = (ids: Iterable<number>) => {
    let any = false;
    for (const id of ids) {
      if (!Number.isFinite(id) || id <= 0) continue;
      any = true;
      let set = itemExclusiveGroups.get(id);
      if (!set) {
        set = new Set<number>();
        itemExclusiveGroups.set(id, set);
      }
      set.add(groupIndex);
    }
    if (any) groupIndex += 1;
  };
  addGroup(bootsItemIds);
  for (const group of ITEM_EXCLUSIVE_GROUP_LIST) {
    addGroup(group);
  }
}

// Seed hardcoded groups so exclusivity works before item.json loads.
rebuildItemExclusiveGroups();

/**
 * True when `candidateId` collides with an already-owned id (exact duplicate or
 * same exclusive group: Boots, Hydra, Fatality, Blight, …).
 * Upgrade paths (component → finished) are allowed.
 */
export function itemConflictsWith(
  ownedIds: number[],
  candidateId: number,
): boolean {
  const cand = Number(candidateId);
  if (!Number.isFinite(cand) || cand <= 0) return false;
  if (ownedIds.includes(cand)) return true;
  // Legal build path: Tear→Manamune, Last Whisper→LDR, Sheen→Trinity, …
  if (
    ownedIds.some(
      (id) => itemIsUpgradeOf(cand, id) || itemIsUpgradeOf(id, cand),
    )
  ) {
    return false;
  }
  const candGroups = itemExclusiveGroups.get(cand);
  if (!candGroups || candGroups.size === 0) return false;
  for (const id of ownedIds) {
    const groups = itemExclusiveGroups.get(id);
    if (!groups) continue;
    for (const g of candGroups) {
      if (groups.has(g)) return true;
    }
  }
  return false;
}

/** Live Client / display name aliases → DDragon champion id */
const CHAMPION_NAME_ALIASES: Record<string, string> = {
  wukong: "MonkeyKing",
  monkeyking: "MonkeyKing",
  renataglasc: "Renata",
  renata: "Renata",
  belveth: "Belveth",
  "bel'veth": "Belveth",
  chaoshin: "Chogath",
  chogath: "Chogath",
  "cho'gath": "Chogath",
  kaisa: "Kaisa",
  "kai'sa": "Kaisa",
  khazix: "Khazix",
  "kha'zix": "Khazix",
  kogmaw: "KogMaw",
  "kog'maw": "KogMaw",
  leblanc: "Leblanc",
  "le blanc": "Leblanc",
  "nunu & willump": "Nunu",
  nunu: "Nunu",
  rekSai: "RekSai",
  reksai: "RekSai",
  "rek'sai": "RekSai",
  velkoz: "Velkoz",
  "vel'koz": "Velkoz",
  fiddlesticks: "FiddleSticks",
  fiddlestick: "FiddleSticks",
};

export function setDdragonVersion(version: string, cdnBase?: string) {
  cachedVersion = version;
  cachedCdn = cdnBase ?? `https://ddragon.leagueoflegends.com/cdn/${version}`;
}

export function getDdragonVersion() {
  return cachedVersion;
}

export type ChampionSearchHit = {
  championId: number;
  /** DDragon id e.g. MonkeyKing */
  ddragonId: string;
  /** Display name e.g. Wukong */
  name: string;
};

let championCatalog: ChampionSearchHit[] = [];

export function getChampionCatalog(): ChampionSearchHit[] {
  return championCatalog;
}
const championIdToDisplayName = new Map<number, string>();

export function setChampionIdMap(
  data: Record<string, { key?: string; id?: string; name?: string }>,
) {
  championIdToName.clear();
  championNameToId.clear();
  championIdToDisplayName.clear();
  championCatalog = [];
  for (const champ of Object.values(data)) {
    const key = Number(champ.key);
    if (!Number.isFinite(key) || !champ.id) continue;
    championIdToName.set(key, champ.id);
    championNameToId.set(champ.id.toLowerCase(), key);
    const display = champ.name?.trim() || champ.id;
    championIdToDisplayName.set(key, display);
    if (champ.name) {
      championNameToId.set(champ.name.toLowerCase(), key);
      championNameToId.set(champ.name.toLowerCase().replace(/['\s.]/g, ""), key);
    }
    championNameToId.set(champ.id.toLowerCase().replace(/['\s.]/g, ""), key);
    championCatalog.push({
      championId: key,
      ddragonId: champ.id,
      name: display,
    });
  }
  for (const [alias, ddragonId] of Object.entries(CHAMPION_NAME_ALIASES)) {
    const id = championNameToId.get(ddragonId.toLowerCase());
    if (id != null) championNameToId.set(alias.toLowerCase(), id);
  }
}

/** Local champion name search for global search (no network). */
export function searchChampions(
  query: string,
  limit = 8,
): ChampionSearchHit[] {
  const raw = query.trim().toLowerCase();
  if (!raw || raw.includes("#")) return [];
  const compact = raw.replace(/['\s.]/g, "");
  const hits: ChampionSearchHit[] = [];
  for (const c of championCatalog) {
    const name = c.name.toLowerCase();
    const id = c.ddragonId.toLowerCase();
    if (
      name.startsWith(raw) ||
      id.startsWith(raw) ||
      name.replace(/['\s.]/g, "").startsWith(compact) ||
      id.replace(/['\s.]/g, "").startsWith(compact) ||
      name.includes(raw) ||
      id.includes(raw)
    ) {
      hits.push(c);
      if (hits.length >= limit) break;
    }
  }
  return hits;
}

export function championNameFromId(championId: number | string): string | null {
  const id = Number(championId);
  if (!Number.isFinite(id) || id <= 0) return null;
  return championIdToName.get(id) ?? null;
}

/** Human-readable name (e.g. Wukong); falls back to DDragon id. */
export function championDisplayNameFromId(
  championId: number | string,
): string | null {
  const id = Number(championId);
  if (!Number.isFinite(id) || id <= 0) return null;
  return (
    championIdToDisplayName.get(id) ?? championIdToName.get(id) ?? null
  );
}

/** Resolve Live Client / display champion name to numeric key. */
export function championIdFromName(name: string | undefined | null): number | null {
  if (!name) return null;
  const raw = name.trim();
  if (!raw) return null;
  const lower = raw.toLowerCase();
  const compact = lower.replace(/['\s.]/g, "");
  return (
    championNameToId.get(lower) ??
    championNameToId.get(compact) ??
    championNameToId.get(CHAMPION_NAME_ALIASES[lower]?.toLowerCase() ?? "") ??
    championNameToId.get(CHAMPION_NAME_ALIASES[compact]?.toLowerCase() ?? "") ??
    null
  );
}

export function championIconUrl(championIdOrName: string | number) {
  if (!cachedCdn) return "";
  if (typeof championIdOrName === "number" || /^\d+$/.test(String(championIdOrName))) {
    const name = championNameFromId(championIdOrName);
    if (!name) return "";
    return `${cachedCdn}/img/champion/${name}.png`;
  }
  // Resolve display / Match-V5 names (e.g. "Fiddlesticks") to DDragon ids ("FiddleSticks").
  const resolved =
    championNameFromId(championIdFromName(championIdOrName) ?? 0) ??
    String(championIdOrName).trim();
  if (!resolved || resolved === "-") return "";
  return `${cachedCdn}/img/champion/${resolved}.png`;
}

export function itemIconUrl(itemId: number | string) {
  if (!cachedCdn || !itemId || itemId === 0 || itemId === "0") return "";
  return `${cachedCdn}/img/item/${itemId}.png`;
}

export async function loadChampionAbilities(
  championId: number,
): Promise<void> {
  const id = Number(championId);
  if (!Number.isFinite(id) || id <= 0 || !cachedVersion) return;
  if (championAbilityIcons.has(id) && championBaseStats.has(id)) return;
  const existing = abilityLoadPromises.get(id);
  if (existing) return existing;

  const promise = (async () => {
    const champKey = championNameFromId(id);
    if (!champKey) return;
    const res = await fetch(
      `https://ddragon.leagueoflegends.com/cdn/${cachedVersion}/data/en_US/champion/${champKey}.json`,
    );
    if (!res.ok) return;
    const json = (await res.json()) as {
      data?: Record<
        string,
        {
          stats?: Record<string, number>;
          passive?: {
            name?: string;
            description?: string;
            image?: { full?: string };
          };
          spells?: Array<{
            name?: string;
            description?: string;
            image?: { full?: string };
          }>;
        }
      >;
    };
    const detail = json.data?.[champKey];
    if (!detail) return;
    const st = detail.stats ?? {};
    championBaseStats.set(id, {
      hp: Number(st.hp) || 0,
      hpperlevel: Number(st.hpperlevel) || 0,
      attackdamage: Number(st.attackdamage) || 0,
      attackdamageperlevel: Number(st.attackdamageperlevel) || 0,
      attackspeed: Number(st.attackspeed) || 0.625,
      attackspeedperlevel: Number(st.attackspeedperlevel) || 0,
      attackrange: Number(st.attackrange) || 125,
    });
    const icons: ChampionAbilityIcons = {};
    const tips: Partial<Record<AbilitySlot, GameTip>> = {};
    if (detail.passive?.image?.full) {
      icons.P = detail.passive.image.full;
      tips.P = {
        title: detail.passive.name ?? "Passive",
        body: stripRiotHtml(detail.passive.description),
      };
    }
    const slots: AbilitySlot[] = ["Q", "W", "E", "R"];
    detail.spells?.forEach((spell, i) => {
      const slot = slots[i];
      if (!slot || !spell.image?.full) return;
      icons[slot] = spell.image.full;
      tips[slot] = {
        title: spell.name ?? slot,
        body: stripRiotHtml(spell.description),
      };
    });
    championAbilityIcons.set(id, icons);
    championAbilityTips.set(id, tips);
  })().finally(() => {
    abilityLoadPromises.delete(id);
  });

  abilityLoadPromises.set(id, promise);
  await promise;
}

/** Ensure champion base stats are cached (same fetch as abilities). */
export async function ensureChampionBaseStats(
  championId: number,
): Promise<ChampionBaseStats | null> {
  const id = Number(championId);
  if (!Number.isFinite(id) || id <= 0) return null;
  if (!championBaseStats.has(id)) await loadChampionAbilities(id);
  return championBaseStats.get(id) ?? null;
}

export function getChampionBaseStats(
  championId: number | undefined | null,
): ChampionBaseStats | null {
  if (championId == null) return null;
  return championBaseStats.get(Number(championId)) ?? null;
}

/** League growth curve for base + per-level stats. */
export function scaledBaseStat(
  base: number,
  perLevel: number,
  level: number,
): number {
  const lvl = Math.max(1, Math.min(18, Math.floor(level) || 1));
  return base + perLevel * (lvl - 1) * (0.7025 + 0.0175 * (lvl - 1));
}

export function getItemFlatStats(
  itemId: number | undefined | null,
): ItemFlatStats {
  const empty = { flatHP: 0, flatAD: 0, flatAP: 0, percentAS: 0 };
  if (itemId == null || itemId === 0) return empty;
  return itemFlatStats.get(Number(itemId)) ?? empty;
}

export function sumItemFlatStats(itemIds: number[]): ItemFlatStats {
  const out = { flatHP: 0, flatAD: 0, flatAP: 0, percentAS: 0 };
  for (const id of itemIds) {
    const s = getItemFlatStats(id);
    out.flatHP += s.flatHP;
    out.flatAD += s.flatAD;
    out.flatAP += s.flatAP;
    out.percentAS += s.percentAS;
  }
  return out;
}

export function abilityIconUrl(
  championId: number,
  slot: string,
): string {
  if (!cachedCdn) return "";
  const id = Number(championId);
  const key = slot.trim().toUpperCase() as AbilitySlot;
  if (!Number.isFinite(id) || id <= 0) return "";
  if (key !== "P" && key !== "Q" && key !== "W" && key !== "E" && key !== "R") {
    return "";
  }
  const file = championAbilityIcons.get(id)?.[key];
  if (!file) return "";
  // Passive lives under passive/, QWER under spell/
  const folder = key === "P" ? "passive" : "spell";
  return `${cachedCdn}/img/${folder}/${file}`;
}

export function abilityTip(
  championId: number,
  slot: string,
): GameTip | null {
  const id = Number(championId);
  const key = slot.trim().toUpperCase() as AbilitySlot;
  if (!Number.isFinite(id) || id <= 0) return null;
  if (key !== "P" && key !== "Q" && key !== "W" && key !== "E" && key !== "R") {
    return null;
  }
  return championAbilityTips.get(id)?.[key] ?? null;
}

export function spellIconUrl(spellIdOrKey: string | number) {
  if (!cachedCdn) return "";
  if (typeof spellIdOrKey === "number" || /^\d+$/.test(String(spellIdOrKey))) {
    const id = spellKeyToId.get(Number(spellIdOrKey));
    if (!id) return "";
    return `${cachedCdn}/img/spell/${id}.png`;
  }
  return `${cachedCdn}/img/spell/${spellIdOrKey}.png`;
}

const CDRAGON_PERK_BASE =
  "https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/v1/";

export function runeIconUrl(perkOrStyleId: number | string) {
  const id = Number(perkOrStyleId);
  if (!Number.isFinite(id) || id <= 0) return "";
  const path = runeIconPath.get(id);
  if (!path) return "";
  return `${CDRAGON_PERK_BASE}${path.replace(/^\/+/, "").toLowerCase()}`;
}

export function profileIconUrl(iconId: number | string) {
  if (!cachedCdn) return "";
  return `${cachedCdn}/img/profileicon/${iconId}.png`;
}

/** Full-bleed splash art (not versioned under /cdn/{version}/). */
export function championSplashUrl(championId: string, skinNum = 0) {
  if (!championId || championId === "-") return "";
  return `https://ddragon.leagueoflegends.com/cdn/img/champion/splash/${championId}_${skinNum}.jpg`;
}

/** Most-played champion from match list; ties broken randomly. */
export function pickMostPlayedChampion(
  champions: Array<string | undefined>,
): string | null {
  const counts = new Map<string, number>();
  for (const raw of champions) {
    const name = (raw ?? "").trim();
    if (!name || name === "-") continue;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  if (counts.size === 0) return null;
  let best = 0;
  for (const n of counts.values()) best = Math.max(best, n);
  const tied = [...counts.entries()]
    .filter(([, n]) => n === best)
    .map(([name]) => name);
  return tied[Math.floor(Math.random() * tied.length)] ?? null;
}

/** Strip Riot tooltip markup into plain readable text. */
function stripRiotHtml(raw: string | undefined | null): string {
  if (!raw) return "";
  return raw
    .replace(/<(br|BR)\s*\/?>/g, "\n")
    .replace(/<\/?(mainText|stats|active|passive|attention|magicDamage|physicalDamage|trueDamage|shield|healing|speed|status|rules|scale[A-Za-z]*|ornnBonus|rarity[A-Za-z]*|keyword[A-Za-z]*)[^>]*>/gi, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function spellTip(spellKey: number | undefined | null): GameTip | null {
  if (spellKey == null) return null;
  return spellTips.get(Number(spellKey)) ?? null;
}

const RUNE_STYLE_DESCRIPTIONS: Record<number, string> = {
  8000: "Improved attacks and sustained damage",
  8100: "Burst damage and target access",
  8200: "Empowered abilities and resource manipulation",
  8300: "Creative tools and rule bending",
  8400: "Durability and crowd control",
};

export function runeTip(perkOrStyleId: number | undefined | null): GameTip | null {
  if (perkOrStyleId == null) return null;
  return runeTips.get(Number(perkOrStyleId)) ?? null;
}

export function itemTip(itemId: number | undefined | null): GameTip | null {
  if (itemId == null || itemId === 0) return null;
  return itemTips.get(Number(itemId)) ?? null;
}

/** Completed item gold cost from Data Dragon (`gold.total`). */
export function itemGold(itemId: number | undefined | null): number {
  if (itemId == null || itemId === 0) return 0;
  return itemGoldTotal.get(Number(itemId)) ?? 0;
}

/** True for potions / elixirs / control wards and other one-time spend items. */
export function itemIsConsumable(itemId: number | undefined | null): boolean {
  if (itemId == null || itemId === 0) return false;
  return consumableItemIds.has(Number(itemId));
}

/** True for trinket-slot items (wards, oracle lens, …). */
export function itemIsTrinket(itemId: number | undefined | null): boolean {
  if (itemId == null || itemId === 0) return false;
  return trinketItemIds.has(Number(itemId));
}

/** True for boot-line items (basic or completed). */
export function itemIsBoots(itemId: number | undefined | null): boolean {
  if (itemId == null || itemId === 0) return false;
  return bootsItemIds.has(Number(itemId));
}

export function itemIsSupportBase(itemId: number | undefined | null): boolean {
  if (itemId == null || itemId === 0) return false;
  return SUPPORT_BASE_ITEM_IDS.has(Number(itemId));
}

export function itemIsSupportUpgrade(itemId: number | undefined | null): boolean {
  if (itemId == null || itemId === 0) return false;
  return SUPPORT_UPGRADE_ITEM_IDS.has(Number(itemId));
}

/**
 * True when `owned` is the same as `target` or an upgrade of it
 * (reachable by following Data Dragon `into` from `target`).
 */
export function itemIsUpgradeOf(
  owned: number | undefined | null,
  target: number | undefined | null,
): boolean {
  const o = Number(owned);
  const t = Number(target);
  if (!Number.isFinite(o) || o <= 0 || !Number.isFinite(t) || t <= 0) {
    return false;
  }
  if (o === t) return true;
  const seen = new Set<number>();
  const queue = [t];
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const next of itemIntoIds.get(id) ?? []) {
      if (next === o) return true;
      if (!seen.has(next)) queue.push(next);
    }
  }
  return false;
}

/** Owned inventory id satisfies a recommended accept id (exact or upgrade). */
export function itemSatisfiesAccept(
  owned: number | undefined | null,
  acceptId: number | undefined | null,
): boolean {
  return itemIsUpgradeOf(owned, acceptId);
}

const ROLE_QUEST_LABEL: Record<string, string> = {
  TOP: "Top",
  JUNGLE: "Jungle",
  MID: "Mid",
  ADC: "Bot",
  SUPPORT: "Support",
};

/** Default in-progress quest item id per UI role (ddragon how-to text). */
const ROLE_QUEST_ITEM_IDS: Record<string, number> = {
  TOP: 1200,
  MID: 1201,
  ADC: 1202,
  SUPPORT: 1203,
  JUNGLE: 1204,
};

export function roleQuestTip(
  role: string | undefined,
  completed: boolean,
  /** Match-V5 `roleBoundItem` when still the quest tracker. */
  questItemId?: number | null,
): GameTip | null {
  if (!role || !ROLE_QUEST_LABEL[role]) return null;
  const label = ROLE_QUEST_LABEL[role];

  if (completed) {
    return {
      title: `${label} Role Quest`,
      body: "Completed - role reward unlocked this game.",
    };
  }

  const boundId = Number(questItemId) > 0 ? Number(questItemId) : 0;
  const fallbackId = ROLE_QUEST_ITEM_IDS[role] ?? 0;
  const boundTip = boundId > 0 ? itemTip(boundId) : null;
  const fallbackTip = fallbackId > 0 ? itemTip(fallbackId) : null;
  const fromItem =
    boundTip?.body ? boundTip : fallbackTip?.body ? fallbackTip : boundTip || fallbackTip;

  if (fromItem?.title || fromItem?.body) {
    return {
      title: fromItem.title || `${label} Role Quest`,
      body: fromItem.body,
    };
  }

  return {
    title: `${label} Role Quest`,
    body: "Incomplete - role quest was not finished this game.",
  };
}

async function loadSummonerSpellMap(version?: string): Promise<void> {
  const ver = version ?? cachedVersion;
  if (!ver) return;
  const res = await fetch(
    `https://ddragon.leagueoflegends.com/cdn/${ver}/data/en_US/summoner.json`,
  );
  if (!res.ok) throw new Error(`summoner.json HTTP ${res.status}`);
  const json = (await res.json()) as {
    data?: Record<
      string,
      { key?: string; id?: string; name?: string; description?: string }
    >;
  };
  spellKeyToId.clear();
  spellIdToKey.clear();
  spellNameToKey.clear();
  spellTips.clear();
  for (const spell of Object.values(json.data ?? {})) {
    const key = Number(spell.key);
    if (!Number.isFinite(key) || !spell.id) continue;
    spellKeyToId.set(key, spell.id);
    spellIdToKey.set(spell.id.toLowerCase(), key);
    if (spell.name) spellNameToKey.set(spell.name.toLowerCase(), key);
    spellTips.set(key, {
      title: spell.name ?? spell.id,
      body: stripRiotHtml(spell.description),
    });
  }
}

const CDRAGON_SPELL_ICON_BASE =
  "https://raw.communitydragon.org/latest/game/assets/spells/icons2d";

/** Live Client upgraded / renamed spells → base Data Dragon display name. */
const LIVE_SPELL_NAME_ALIASES: Record<string, string> = {
  "unleashed teleport": "teleport",
  "evolved smite": "smite",
  "primal smite": "smite",
  "chilling smite": "smite",
  "challenging smite": "smite",
};

/** Prefer CDragon art for upgraded live spells (Data Dragon only ships base icons). */
const LIVE_SPELL_ICON_OVERRIDES: Record<string, string> = {
  "unleashed teleport": `${CDRAGON_SPELL_ICON_BASE}/unleashed_teleport_new.png`,
  "evolved smite": `${CDRAGON_SPELL_ICON_BASE}/smite_blue.png`,
  "primal smite": `${CDRAGON_SPELL_ICON_BASE}/smite_blue.png`,
  "chilling smite": `${CDRAGON_SPELL_ICON_BASE}/smite_blue.png`,
  "challenging smite": `${CDRAGON_SPELL_ICON_BASE}/smite_red.png`,
};

function spellKeyFromName(name: string): number {
  const direct = spellNameToKey.get(name);
  if (direct) return direct;
  const alias = LIVE_SPELL_NAME_ALIASES[name];
  if (alias) {
    const keyed = spellNameToKey.get(alias);
    if (keyed) return keyed;
  }
  if (name.includes("teleport")) return spellNameToKey.get("teleport") ?? 0;
  if (name.includes("smite")) return spellNameToKey.get("smite") ?? 0;
  return 0;
}

function spellKeyFromRawId(id: string): number {
  const lower = id.toLowerCase();
  const byId = spellIdToKey.get(lower);
  if (byId) return byId;
  // e.g. SummonerTeleportUnleashed / SummonerSmiteAvatarGank
  if (lower.includes("teleport")) {
    return spellIdToKey.get("summonerteleport") ?? 0;
  }
  if (lower.includes("smite")) {
    return spellIdToKey.get("summonersmite") ?? 0;
  }
  return 0;
}

/** Resolve Live Client summoner spell tip keys / display names to numeric spell key. */
export function spellKeyFromLive(spell?: {
  rawDisplayName?: string;
  rawDescription?: string;
  displayName?: string;
} | null): number {
  if (!spell) return 0;
  const raw = spell.rawDisplayName || spell.rawDescription || "";
  const m = /SummonerSpell_([A-Za-z0-9]+)_/.exec(raw);
  if (m?.[1]) {
    const byId = spellKeyFromRawId(m[1]);
    if (byId) return byId;
  }
  const name = spell.displayName?.trim().toLowerCase();
  if (name) return spellKeyFromName(name);
  return 0;
}

/** CDragon icon URL for upgraded live spells; undefined when Data Dragon base icon is fine. */
export function liveSpellIconOverride(spell?: {
  displayName?: string;
} | null): string | undefined {
  const name = spell?.displayName?.trim().toLowerCase();
  if (!name) return undefined;
  return LIVE_SPELL_ICON_OVERRIDES[name];
}

export type RuneTreeSlot = {
  runes: Array<{ id: number; name?: string }>;
};

export type RuneTreeStyle = {
  id: number;
  name: string;
  slots: RuneTreeSlot[];
};

type RuneStyleJson = {
  id: number;
  name?: string;
  icon: string;
  slots?: Array<{
    runes?: Array<{
      id: number;
      name?: string;
      icon: string;
      shortDesc?: string;
      longDesc?: string;
    }>;
  }>;
};

let runeStyles: RuneTreeStyle[] = [];

/** Precision / Domination / Sorcery / Resolve / Inspiration trees. */
export function getRuneStyles(): RuneTreeStyle[] {
  return runeStyles;
}

export function getRuneStyle(styleId: number): RuneTreeStyle | undefined {
  return runeStyles.find((s) => s.id === styleId);
}

/**
 * Stat shard rows (offense / flex / defense). Selected ids come from
 * recommendation meta.statPerks; inactive options stay visible greyed out.
 */
export const STAT_SHARD_ROWS: number[][] = [
  [5008, 5005, 5007],
  [5008, 5010, 5001],
  [5011, 5013, 5001],
];

async function loadRuneIconMap(version?: string): Promise<void> {
  const ver = version ?? cachedVersion;
  if (!ver) return;
  const res = await fetch(
    `https://ddragon.leagueoflegends.com/cdn/${ver}/data/en_US/runesReforged.json`,
  );
  if (!res.ok) throw new Error(`runesReforged.json HTTP ${res.status}`);
  const styles = (await res.json()) as RuneStyleJson[];
  const nextIcons = new Map<number, string>();
  const nextTips = new Map<number, GameTip>();
  const nextStyles: RuneTreeStyle[] = [];
  for (const style of styles) {
    if (style.id && style.icon) nextIcons.set(style.id, style.icon);
    if (style.id && style.name) {
      nextTips.set(style.id, {
        title: style.name,
        body: RUNE_STYLE_DESCRIPTIONS[style.id],
      });
    }
    const slots: RuneTreeSlot[] = [];
    for (const slot of style.slots ?? []) {
      const runes: RuneTreeSlot["runes"] = [];
      for (const rune of slot.runes ?? []) {
        if (rune.id && rune.icon) nextIcons.set(rune.id, rune.icon);
        if (rune.id && rune.name) {
          nextTips.set(rune.id, {
            title: rune.name,
            body: stripRiotHtml(rune.longDesc || rune.shortDesc),
          });
        }
        if (rune.id) runes.push({ id: rune.id, name: rune.name });
      }
      slots.push({ runes });
    }
    if (style.id) {
      nextStyles.push({
        id: style.id,
        name: style.name?.trim() || String(style.id),
        slots,
      });
    }
  }
  await loadCdragonPerkIcons(nextIcons, nextTips).catch(() => undefined);
  runeIconPath.clear();
  for (const [k, v] of nextIcons) runeIconPath.set(k, v);
  runeTips.clear();
  for (const [k, v] of nextTips) runeTips.set(k, v);
  runeStyles = nextStyles;
}

function cdragonPerkRelPath(iconPath: string): string {
  const p = iconPath.replace(/\\/g, "/");
  const v1 = p.match(/\/v1\/(.+)$/i);
  if (v1?.[1]) return v1[1];
  const assets = p.match(/\/assets\/(.+)$/i);
  if (assets?.[1]) return assets[1];
  return p.replace(/^\/+/, "");
}

/** Stat shards and any perks missing from Data Dragon. */
async function loadCdragonPerkIcons(
  targetIcons: Map<number, string>,
  targetTips: Map<number, GameTip>,
): Promise<void> {
  const res = await fetch(
    "https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/v1/perks.json",
  );
  if (!res.ok) return;
  const perks = (await res.json()) as Array<{
    id?: number;
    name?: string;
    iconPath?: string;
    shortDesc?: string;
    longDesc?: string;
  }>;
  for (const perk of perks) {
    const id = Number(perk.id);
    if (!Number.isFinite(id) || id <= 0) continue;
    if (perk.iconPath && !targetIcons.has(id)) {
      targetIcons.set(id, cdragonPerkRelPath(perk.iconPath));
    }
    if (perk.name && !targetTips.has(id)) {
      targetTips.set(id, {
        title: perk.name,
        body: stripRiotHtml(perk.longDesc || perk.shortDesc),
      });
    }
  }
}

async function loadItemTipMap(version?: string): Promise<void> {
  const ver = version ?? cachedVersion;
  if (!ver) return;
  const res = await fetch(
    `https://ddragon.leagueoflegends.com/cdn/${ver}/data/en_US/item.json`,
  );
  if (!res.ok) throw new Error(`item.json HTTP ${res.status}`);
  const json = (await res.json()) as {
    data?: Record<
      string,
      {
        name?: string;
        description?: string;
        plaintext?: string;
        consumed?: boolean;
        consumable?: boolean;
        tags?: string[];
        gold?: { total?: number };
        from?: string[];
        into?: string[];
        stats?: Record<string, number>;
      }
    >;
  };
  itemTips.clear();
  itemGoldTotal.clear();
  consumableItemIds.clear();
  trinketItemIds.clear();
  bootsItemIds.clear();
  itemFromIds.clear();
  itemIntoIds.clear();
  itemFlatStats.clear();
  for (const [idStr, item] of Object.entries(json.data ?? {})) {
    const id = Number(idStr);
    if (!Number.isFinite(id) || !item.name) continue;
    const body =
      stripRiotHtml(item.description) || stripRiotHtml(item.plaintext);
    itemTips.set(id, { title: item.name, body: body || undefined });
    const total = Number(item.gold?.total);
    if (Number.isFinite(total) && total > 0) itemGoldTotal.set(id, total);
    const tags = item.tags ?? [];
    if (
      item.consumed === true ||
      item.consumable === true ||
      tags.includes("Consumable")
    ) {
      consumableItemIds.add(id);
    }
    if (tags.includes("Trinket")) {
      trinketItemIds.add(id);
    }
    if (tags.includes("Boots")) {
      bootsItemIds.add(id);
    }
    const from = (item.from ?? [])
      .map((x) => Number(x))
      .filter((n) => Number.isFinite(n) && n > 0);
    if (from.length > 0) itemFromIds.set(id, from);
    const into = (item.into ?? [])
      .map((x) => Number(x))
      .filter((n) => Number.isFinite(n) && n > 0);
    if (into.length > 0) itemIntoIds.set(id, into);
    const st = item.stats ?? {};
    const flatHP = Number(st.FlatHPPoolMod) || 0;
    const flatAD = Number(st.FlatPhysicalDamageMod) || 0;
    const flatAP = Number(st.FlatMagicDamageMod) || 0;
    const percentAS = Number(st.PercentAttackSpeedMod) || 0;
    if (flatHP || flatAD || flatAP || percentAS) {
      itemFlatStats.set(id, { flatHP, flatAD, flatAP, percentAS });
    }
  }
  rebuildItemExclusiveGroups();
}

export async function loadDdragonGameData(version?: string): Promise<void> {
  await Promise.all([
    loadSummonerSpellMap(version),
    loadRuneIconMap(version),
    loadItemTipMap(version),
  ]);
}

const ROLE_QUEST_CDN =
  "https://raw.communitydragon.org/latest/game/assets/ux/lol";

const ROLE_QUEST_SLUG: Record<string, string> = {
  TOP: "top",
  JUNGLE: "jungle",
  MID: "mid",
  ADC: "bot",
  SUPPORT: "support",
};

/** Community Dragon role-quest complete / progress icons. */
export function roleQuestIconUrl(
  role: string | undefined,
  completed: boolean,
): string {
  const slug = role ? ROLE_QUEST_SLUG[role] : undefined;
  if (!slug) return "";
  const state = completed ? "complete" : "progress";
  return `${ROLE_QUEST_CDN}/rolequest_icon${slug}_${state}.png`;
}

const MASTERY_CREST_CDN =
  "https://raw.communitydragon.org/latest/game/assets/ux/mastery/legendarychampionmastery";

/**
 * Community Dragon mastery crest.
 * Available assets: level 0 and 4–10 (1–3 fall back to 0).
 */
export function masteryCrestUrl(level: number | undefined | null): string {
  const n = Number(level);
  let crest = 0;
  if (Number.isFinite(n) && n > 0) {
    if (n >= 10) crest = 10;
    else if (n >= 4) crest = Math.floor(n);
    else crest = 0;
  }
  return `${MASTERY_CREST_CDN}/masterycrest_level${crest}.png`;
}

/** Local mark-of-mastery asset in /public. */
export function masteryMarkUrl(): string {
  return "/mark_of_mastery.svg";
}
