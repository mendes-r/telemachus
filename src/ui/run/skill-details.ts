import type { Inventory, RecordedSkill } from "../../engine/index.js";
import { skillOptions } from "../editor/pickers.js";

/** What is known about each skill, by name: from a Run's record, or from the Inventory when there is no Run. */
export type SkillDetails = Record<string, RecordedSkill>;

export const inventorySkills = (inventory: Inventory): SkillDetails =>
  Object.fromEntries(
    skillOptions(inventory).map(({ name, description, scripts }) => [
      name,
      { description: description ?? "", scripts },
    ]),
  );

export const scriptedSkills = (skills: SkillDetails): ReadonlySet<string> =>
  new Set(Object.keys(skills).filter((name) => skills[name]!.scripts.length > 0));
