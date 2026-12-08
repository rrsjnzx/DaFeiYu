import {INTERIOR_LAYOUT} from './interior-layout.mjs';

// World x/z are the same metres used by navigation and furniture registration.
export function roomZone(roomId, actor = {}) {
  const room = INTERIOR_LAYOUT.rooms[roomId];
  if (room) return {id:room.id, label:room.name};
  if (actor.floor === 'attic') return {id:'hall.attic', label:'阁楼'};
  if (actor.floor === 'upper') return {id:'hall.upper', label:'二楼回廊'};
  const [x,,z] = actor.worldPoint ?? [];
  if (z > 7 && x < 5) return {id:'hall.kitchen', label:'厨房'};
  if (z > 9.1 && x < 7.25) return {id:'hall.dining', label:'餐区'};
  if (z < 5.4) return {id:'hall.foyer', label:'一楼门厅'};
  return {id:'hall.living', label:'客厅'};
}
