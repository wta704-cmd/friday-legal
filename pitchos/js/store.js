// Shared in-memory state for one signed-in session: profile, teams, the
// selected team, its members and its matches. Views read from here and call the
// loaders when something changed.

import { profiles, teams as teamsApi, matches as matchesApi } from './api.js';
import { readPrefs, writePrefs } from './ui.js';
import { isBoard, isPresident, isStaff } from './lib/roles.js';

export const state = {
  profile: null,
  teams: [],
  teamId: null,
  members: [],
  matches: [],
  config: null,
};

export function reset() {
  state.profile = null;
  state.teams = [];
  state.teamId = null;
  state.members = [];
  state.matches = [];
}

export async function loadProfile() {
  state.profile = await profiles.mine();
  return state.profile;
}

export async function loadTeams() {
  state.teams = (await teamsApi.list()) || [];
  const prefs = readPrefs();
  const stored = state.teams.some((team) => team.id === prefs.teamId) ? prefs.teamId : null;
  state.teamId = stored || state.teams[0]?.id || null;
  if (state.teamId && state.teamId !== prefs.teamId) writePrefs({ teamId: state.teamId });
  return state.teams;
}

export function selectTeam(teamId) {
  if (state.teamId === teamId) return;
  state.teamId = teamId;
  state.members = [];
  state.matches = [];
  writePrefs({ teamId });
}

export function currentTeam() {
  return state.teams.find((team) => team.id === state.teamId) || null;
}

export function myMember() {
  const uid = state.profile?.id;
  return state.members.find((member) => member.user_id === uid) || null;
}

export function myRole() {
  return myMember()?.role || null;
}

/** 운영진(회장·부회장·주장·코치·서기): 경기·라인업·자체전·티어/포지션. */
export function canManage() {
  return isStaff(myRole());
}

/** 임원(회장·부회장): 팀 수정, 직책 임명. */
export function canEditTeam() {
  return isBoard(myRole());
}

/**
 * 자체전 팀 짜기 권한 — 회장·부회장만(2026-12-30, 서버 0046 can_build_scrimmage_teams).
 * 주장·코치·서기(운영진)와 선수는 팀 짜기 버튼·편집 보드가 없고 저장된 편성만 읽는다.
 */
export function canBuildScrimmageTeams() {
  return isBoard(myRole());
}

/** 회장: 팀 삭제, 회장 위임, 회장 직책 변경. */
export function isTeamPresident() {
  return isPresident(myRole());
}

export async function loadMembers(teamId = state.teamId) {
  if (!teamId) {
    state.members = [];
    return state.members;
  }
  state.members = (await teamsApi.members(teamId)) || [];
  return state.members;
}

export async function loadMatches(teamId = state.teamId) {
  if (!teamId) {
    state.matches = [];
    return state.matches;
  }
  state.matches = (await matchesApi.list(teamId)) || [];
  return state.matches;
}

export function memberName(userId) {
  return state.members.find((member) => member.user_id === userId)?.display_name || '팀원';
}

export function memberMap() {
  return new Map(state.members.map((member) => [member.user_id, member]));
}
