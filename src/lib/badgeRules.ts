/** Inputs for evaluating Urban match badges from Match-V5 (+ optional timeline). */
export type BadgeMatchContext = {
  matchId: string;
  gameDuration: number;
  win: boolean;
  kills: number;
  deaths: number;
  assists: number;
  cs: number;
  visionScore: number;
  ccScore: number;
  damageDealt: number;
  teamPosition: string;
  teamDamagePercentage: number;
  damageDealtToBuildings: number;
  damageSelfMitigated: number;
  killParticipation: number;
  dragonTakedowns: number;
  baronTakedowns: number;
  riftHeraldTakedowns: number;
  totalTimeSpentDead: number;
  wardsPlaced: number;
  visionWardsBoughtInGame: number;
  goldPerMinute: number;
  damageTakenOnTeamPercentage: number;
  healsOnTeammates: number;
  shieldsOnTeammates: number;
  /** Ally support's champion damage (0 if none / self is support). */
  allySupportDamage: number;
  /** True if this player has the lowest GPM in the lobby. */
  lowestGoldPerMinuteInLobby: boolean;
  /** True if this player has the lowest KP on their team. */
  lowestKillParticipationOnTeam: boolean;
  /** From timeline: deaths with timestamp < 10 min. */
  earlyDeathsBefore10?: number;
  /** From timeline: max (enemyGold - allyGold) during the game. */
  maxGoldDeficit?: number;
  /**
   * Estimated seconds this player spent under enemy CC.
   * Match-V5 has no direct "CC received"; we attribute enemy timeCCingOthers
   * by this player's share of team damage taken.
   */
  estimatedCcReceived: number;
  /** Challenges: fights survived after being immobilized 3+ times. */
  survivedThreeImmobilizesInFight: number;
};

export function minutesPlayed(gameDuration: number): number {
  return Math.max(gameDuration / 60, 1 / 60);
}

export function evaluateMatchBadges(ctx: BadgeMatchContext): string[] {
  const keys: string[] = [];
  const mins = minutesPlayed(ctx.gameDuration);
  const kda =
    ctx.deaths === 0
      ? ctx.kills + ctx.assists
      : (ctx.kills + ctx.assists) / ctx.deaths;
  const takedowns = ctx.kills + ctx.assists;
  const csPerMin = ctx.cs / mins;
  const visionPerMin = ctx.visionScore / mins;

  // Positive
  if (ctx.teamDamagePercentage >= 0.35) keys.push("one_man_army");
  if (ctx.deaths === 0 && ctx.gameDuration >= 15 * 60) keys.push("untouchable");
  if (ctx.damageDealtToBuildings >= 8000) keys.push("demolitionist");
  if (visionPerMin >= 2.0) keys.push("all_seeing");
  if (ctx.ccScore >= 45) keys.push("lockdown");
  if (ctx.damageSelfMitigated >= 40000 && ctx.deaths < 4) keys.push("brick_wall");
  if (csPerMin >= 9.0) keys.push("cs_vacuum");
  if (ctx.healsOnTeammates + ctx.shieldsOnTeammates >= 15000) {
    keys.push("guardian_angel");
  }
  if (
    ctx.dragonTakedowns + ctx.baronTakedowns + ctx.riftHeraldTakedowns >=
    4
  ) {
    keys.push("objective_hunter");
  }
  if (kda >= 8.0 && takedowns >= 10) keys.push("surgical");
  if (ctx.killParticipation >= 0.75) keys.push("playmaker");
  if (
    ctx.win &&
    ctx.maxGoldDeficit != null &&
    ctx.maxGoldDeficit >= 5000
  ) {
    keys.push("comeback_kid");
  }

  // Negative
  if (
    ctx.gameDuration > 0 &&
    ctx.totalTimeSpentDead / ctx.gameDuration >= 0.25
  ) {
    keys.push("gray_screen");
  }
  // All roles — player was under a lot of CC (not their own CC score).
  if (
    ctx.gameDuration > 25 * 60 &&
    (ctx.estimatedCcReceived >= 50 ||
      ctx.survivedThreeImmobilizesInFight >= 5)
  ) {
    keys.push("not_going_anywhere");
  }
  if (
    ctx.teamPosition !== "UTILITY" &&
    ctx.allySupportDamage > 0 &&
    ctx.damageDealt < ctx.allySupportDamage
  ) {
    keys.push("pacifist");
  }
  if (ctx.gameDuration >= 20 * 60 && ctx.wardsPlaced < 5) keys.push("blackout");
  if (ctx.deaths >= 10) keys.push("cannon_fodder");
  if (csPerMin >= 7.5 && ctx.killParticipation < 0.2) keys.push("afk_farmer");
  if (ctx.gameDuration >= 20 * 60 && ctx.damageDealtToBuildings < 500) {
    keys.push("turret_allergy");
  }
  if (ctx.deaths >= 7 && ctx.damageDealt / ctx.deaths < 600) {
    keys.push("glass_cannon");
  }
  if (
    ctx.teamPosition === "UTILITY" &&
    ctx.gameDuration >= 25 * 60 &&
    ctx.visionWardsBoughtInGame === 0
  ) {
    keys.push("pink_ward_allergy");
  }
  if (ctx.lowestGoldPerMinuteInLobby) keys.push("pocket_change");
  if (
    !ctx.win &&
    ctx.killParticipation < 0.25 &&
    ctx.lowestKillParticipationOnTeam
  ) {
    keys.push("solo_mission");
  }
  if ((ctx.earlyDeathsBefore10 ?? 0) >= 4) keys.push("early_checkout");
  if (
    (ctx.teamPosition === "BOTTOM" || ctx.teamPosition === "MIDDLE") &&
    ctx.damageTakenOnTeamPercentage >= 0.35 &&
    ctx.deaths >= 6
  ) {
    keys.push("skillshot_magnet");
  }

  return keys;
}

export function needsTimeline(ctx: Omit<BadgeMatchContext, "earlyDeathsBefore10" | "maxGoldDeficit">): {
  earlyCheckout: boolean;
  comeback: boolean;
} {
  return {
    earlyCheckout: ctx.deaths >= 4,
    comeback: ctx.win,
  };
}

/** Parse Match-V5 timeline for early deaths + max gold deficit. */
export function parseTimelineExtras(
  timeline: Record<string, unknown>,
  myParticipantId: number,
  myTeamId: number,
): { earlyDeathsBefore10: number; maxGoldDeficit: number } {
  const info = timeline.info as Record<string, unknown> | undefined;
  const frames = (info?.frames as Array<Record<string, unknown>>) ?? [];
  let earlyDeathsBefore10 = 0;
  let maxGoldDeficit = 0;

  for (const frame of frames) {
    const events = (frame.events as Array<Record<string, unknown>>) ?? [];
    for (const ev of events) {
      if (String(ev.type ?? "") !== "CHAMPION_KILL") continue;
      const ts = Number(ev.timestamp ?? 0);
      const victim = Number(ev.victimId ?? 0);
      if (victim === myParticipantId && ts < 600_000) {
        earlyDeathsBefore10 += 1;
      }
    }

    const pf = (frame.participantFrames as Record<string, Record<string, unknown>>) ?? {};
    let allyGold = 0;
    let enemyGold = 0;
    for (const [pid, pframe] of Object.entries(pf)) {
      const gold = Number(pframe.totalGold ?? pframe.currentGold ?? 0);
      // Timeline participantFrames are keyed by participantId string; team from match needed.
      // We store teamId on participants separately - use participantId mapping if present.
      const teamId = Number(pframe.teamId ?? 0);
      if (teamId === myTeamId) allyGold += gold;
      else if (teamId) enemyGold += gold;
      else {
        // Fallback: Riot timeline frames often lack teamId - infer 1-5 blue, 6-10 red
        const id = Number(pid);
        const inferredTeam = id <= 5 ? 100 : 200;
        if (inferredTeam === myTeamId) allyGold += gold;
        else enemyGold += gold;
      }
    }
    const deficit = enemyGold - allyGold;
    if (deficit > maxGoldDeficit) maxGoldDeficit = deficit;
  }

  return { earlyDeathsBefore10, maxGoldDeficit };
}

export function buildBadgeContextFromMatch(
  me: Record<string, unknown>,
  participants: Array<Record<string, unknown>>,
  matchId: string,
  gameDuration: number,
): BadgeMatchContext {
  const challenges = (me.challenges as Record<string, unknown> | undefined) ?? {};
  const myTeam = Number(me.teamId ?? 0);
  const kills = Number(me.kills ?? 0);
  const deaths = Number(me.deaths ?? 0);
  const assists = Number(me.assists ?? 0);
  const cs =
    Number(me.totalMinionsKilled ?? 0) + Number(me.neutralMinionsKilled ?? 0);
  const mins = minutesPlayed(gameDuration);
  const goldEarned = Number(me.goldEarned ?? 0);
  const goldPerMinute =
    Number(challenges.goldPerMinute ?? 0) || goldEarned / mins;
  const teamPosition = String(
    me.teamPosition ?? me.individualPosition ?? "",
  ).toUpperCase();

  const allies = participants.filter((p) => Number(p.teamId ?? 0) === myTeam);
  const enemies = participants.filter((p) => Number(p.teamId ?? 0) !== myTeam);
  const support = allies.find((p) => {
    const pos = String(p.teamPosition ?? p.individualPosition ?? "").toUpperCase();
    return pos === "UTILITY";
  });
  const allySupportDamage =
    support && String(support.puuid ?? "") !== String(me.puuid ?? "")
      ? Number(support.totalDamageDealtToChampions ?? 0)
      : 0;

  const enemyCcDealt = enemies.reduce(
    (sum, p) => sum + Number(p.timeCCingOthers ?? 0),
    0,
  );
  const damageTakenShare = Number(
    challenges.damageTakenOnTeamPercentage ?? 0,
  );
  // Attribute enemy CC by how much of the team's damage this player soaked.
  const estimatedCcReceived = enemyCcDealt * Math.max(0, damageTakenShare);
  const survivedThreeImmobilizesInFight = Number(
    challenges.survivedThreeImmobilizesInFight ?? 0,
  );

  const allGpm = participants.map((p) => {
    const ch = (p.challenges as Record<string, unknown> | undefined) ?? {};
    const g = Number(p.goldEarned ?? 0);
    const gpm = Number(ch.goldPerMinute ?? 0) || g / mins;
    return { puuid: String(p.puuid ?? ""), gpm };
  });
  const myGpm = goldPerMinute;
  const minGpm = Math.min(...allGpm.map((x) => x.gpm));
  const lowestGoldPerMinuteInLobby = myGpm <= minGpm + 1e-6;

  const allyKp = allies.map((p) => {
    const ch = (p.challenges as Record<string, unknown> | undefined) ?? {};
    return {
      puuid: String(p.puuid ?? ""),
      kp: Number(ch.killParticipation ?? 0),
    };
  });
  const myKp = Number(challenges.killParticipation ?? 0);
  const minKp = Math.min(...allyKp.map((x) => x.kp));
  const lowestKillParticipationOnTeam =
    allyKp.filter((x) => x.kp <= minKp + 1e-9).length >= 1 &&
    myKp <= minKp + 1e-9;

  return {
    matchId,
    gameDuration,
    win: Boolean(me.win),
    kills,
    deaths,
    assists,
    cs,
    visionScore: Number(me.visionScore ?? 0),
    ccScore: Number(me.timeCCingOthers ?? 0),
    damageDealt: Number(me.totalDamageDealtToChampions ?? 0),
    teamPosition,
    teamDamagePercentage: Number(challenges.teamDamagePercentage ?? 0),
    damageDealtToBuildings: Number(me.damageDealtToBuildings ?? 0),
    damageSelfMitigated: Number(me.damageSelfMitigated ?? 0),
    killParticipation: myKp,
    dragonTakedowns: Number(
      me.dragonTakedowns ?? challenges.dragonTakedowns ?? 0,
    ),
    baronTakedowns: Number(me.baronTakedowns ?? challenges.baronTakedowns ?? 0),
    riftHeraldTakedowns: Number(
      me.riftHeraldTakedowns ?? challenges.riftHeraldTakedowns ?? 0,
    ),
    totalTimeSpentDead: Number(me.totalTimeSpentDead ?? 0),
    wardsPlaced: Number(me.wardsPlaced ?? 0),
    visionWardsBoughtInGame: Number(me.visionWardsBoughtInGame ?? 0),
    goldPerMinute,
    damageTakenOnTeamPercentage: Number(
      challenges.damageTakenOnTeamPercentage ?? 0,
    ),
    healsOnTeammates: Number(me.totalHealsOnTeammates ?? 0),
    shieldsOnTeammates: Number(me.totalDamageShieldedOnTeammates ?? 0),
    allySupportDamage,
    lowestGoldPerMinuteInLobby,
    lowestKillParticipationOnTeam,
    estimatedCcReceived,
    survivedThreeImmobilizesInFight,
  };
}
