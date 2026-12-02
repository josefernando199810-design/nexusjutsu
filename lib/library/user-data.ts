import { mkdir, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { ownerFolder } from "../auth/ownership.ts";
import { allCharacters, characterDir, removeCharacter } from "../characters.ts";
import type { Character, Generation, Project } from "../contracts.ts";
import * as store from "../store/index.ts";
import { dataDir } from "../store/index.ts";
import { PRESETS, type UserPreset } from "../user-presets.ts";
import { isToolGeneration, cancelRun } from "../tools/runner.ts";
import { allGenerations, deleteGeneration, GENERATIONS, generationDir, isFinished, libraryDir } from "./generations.ts";
import { PROJECTS, removeProject } from "./projects.ts";
import { cancelGeneration } from "./watcher.ts";

// Qué pasa con los datos de una cuenta eliminada (DELETE /api/users/[id]?archivos=borrar|conservar).
// Ver docs/DISENO_MULTIUSUARIO.md, «Notas de implementación (fase 4)».

const owned = <T extends { ownerId?: string | null }>(items: T[], userId: string) => items.filter((item) => item.ownerId === userId);

/** Cancela lo que la cuenta tenga en curso. Si ComfyUI no responde, se sigue: borrar o conservar no debe fallar por eso. */
async function cancelActive(userId: string) {
  for (const generation of owned(await allGenerations(), userId)) {
    if (isFinished(generation)) continue;
    try {
      if (isToolGeneration(generation)) await cancelRun(generation.id);
      else await cancelGeneration(generation.id);
    } catch (error) {
      console.error(`No se pudo cancelar la generación ${generation.id} al eliminar la cuenta ${userId}.`, error);
    }
  }
}

/** archivos=borrar: elimina sus generaciones, personajes y proyectos, y sus carpetas usuarios/<id>. */
export async function deleteUserData(userId: string) {
  const folder = ownerFolder({ ownerId: userId }); // valida el id antes de usarlo en una ruta
  await cancelActive(userId);
  for (const generation of owned(await allGenerations(), userId)) await deleteGeneration(generation.id);
  for (const character of owned(await allCharacters(), userId)) await removeCharacter(character);
  for (const project of owned(await store.list<Project>(PROJECTS), userId)) await removeProject(project.id);
  for (const preset of owned(await store.list<UserPreset>(PRESETS), userId)) await store.remove(PRESETS, preset.id);
  await rm(join(await libraryDir(), ...folder), { recursive: true, force: true });
  await rm(join(dataDir(), "characters", ...folder), { recursive: true, force: true });
}

// Mueve la carpeta de un registro a la ruta sin dueño. Si no existía, no hay nada que mover.
async function moveFolder(from: string, to: string) {
  await mkdir(dirname(to), { recursive: true });
  await rename(from, to).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
  });
}

/**
 * archivos=conservar: los registros se quedan, pero sin dueño (solo los ve la administración) y con sus carpetas en la
 * ruta de siempre. No se deja el ownerId del usuario borrado: el id es el nombre de usuario y, si alguien creara otra
 * cuenta con ese nombre, heredaría estos datos.
 */
export async function releaseUserData(userId: string) {
  const folder = ownerFolder({ ownerId: userId });
  await cancelActive(userId);
  for (const generation of owned(await allGenerations(), userId)) {
    await moveFolder(await generationDir(generation), await generationDir({ id: generation.id }));
    await store.update<Generation>(GENERATIONS, generation.id, { ownerId: undefined });
  }
  for (const character of owned(await allCharacters(), userId)) {
    await moveFolder(characterDir(character), characterDir({ id: character.id }));
    await store.update<Character>("characters", character.id, { ownerId: undefined });
  }
  for (const project of owned(await store.list<Project>(PROJECTS), userId)) await store.update<Project>(PROJECTS, project.id, { ownerId: undefined });
  // Sus configuraciones guardadas pasan a la administración (ownerId null), igual que el resto de sus datos.
  for (const preset of owned(await store.list<UserPreset>(PRESETS), userId)) await store.update<UserPreset>(PRESETS, preset.id, { ownerId: null, submittedToAdmin: false });
  // Solo quedan carpetas vacías (o restos sin registro): se quitan.
  await rm(join(await libraryDir(), ...folder), { recursive: true, force: true });
  await rm(join(dataDir(), "characters", ...folder), { recursive: true, force: true });
}
