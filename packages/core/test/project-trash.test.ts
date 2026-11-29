import { describe, expect, it, vi } from 'vitest';
import {
  assignAsset,
  createAsset,
  createProject,
  emptyTrash,
  getProject,
  listAssignmentsOfAsset,
  listMembersOfProject,
  listProjects,
  listTrashedProjects,
  NotFoundError,
  purgeProject,
  removeAssignment,
  restoreProject,
  trashAsset,
  trashedProjectCount,
  trashProject,
  updateAssignment,
  updateProject,
  WorkspaceManager,
  type JobControl,
  type WorkspaceSession,
} from '../src/index.js';
import { createFakeHost } from './fakes.js';

const IN_TRASH = 'The project is in the trash';
const NOT_IN_TRASH = 'The project is not in the trash';
const UNKNOWN_ID = '99999999-9999-4999-8999-999999999999';
const IDLE_CONTROL: JobControl = {
  wake() {},
  async cancel() {},
  async cancelAll() {
    return 0;
  },
};

/** A workspace with the projects `Game` and `Demo` and the assets `Pump` (in both) and `Motel` (in `Game`). */
async function openSession() {
  const fake = createFakeHost();
  let tick = 0;
  fake.host.now = () => new Date(Date.UTC(2026, 0, 1, 0, tick++, 0));
  const manager = new WorkspaceManager(fake.host);
  await manager.create({ name: 'Demo', rootPath: '/ws/a' });
  const session: WorkspaceSession = await manager.read(async (s) => s);
  const typeId = (await session.database.assetTypes.list())[0]!.id;
  const project = await createProject(session, { name: 'Game' });
  const demo = await createProject(session, { name: 'Demo' });
  const pump = await createAsset(session, { name: 'Pump', typeId });
  const motel = await createAsset(session, { name: 'Motel', typeId });
  await assignAsset(session, { projectId: project.id, assetId: pump.id });
  await assignAsset(session, { projectId: demo.id, assetId: pump.id });
  await assignAsset(session, { projectId: project.id, assetId: motel.id });
  return { session, project, demo, pump, motel };
}

const refusal = (message: string) => expect.objectContaining({ code: 'invalid_operation', message });

describe('trash, restore and purge', () => {
  it('trashes once and answers the fixed refusal the second time', async () => {
    const { session, project } = await openSession();
    await trashProject(session, project.id);
    await expect(trashProject(session, project.id)).rejects.toEqual(refusal(IN_TRASH));
    await expect(trashProject(session, UNKNOWN_ID)).rejects.toBeInstanceOf(NotFoundError);
    expect((await session.database.projects.get(project.id))?.deletedAt).not.toBeNull();
  });

  it('restores with the assignments as they were; a live project is refused', async () => {
    const { session, project, pump } = await openSession();
    const key = { projectId: project.id, assetId: pump.id };
    const before = await session.database.projectAssets.get(key);
    await expect(restoreProject(session, project.id)).rejects.toEqual(refusal(NOT_IN_TRASH));
    await trashProject(session, project.id);
    const restored = await restoreProject(session, project.id);
    expect(restored.deletedAt).toBeNull();
    await expect(session.database.projectAssets.get(key)).resolves.toEqual(before);
    await expect(restoreProject(session, UNKNOWN_ID)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('purges only a trashed project, with its assignments', async () => {
    const { session, project, pump } = await openSession();
    await expect(purgeProject(session, project.id)).rejects.toEqual(refusal(NOT_IN_TRASH));
    await trashProject(session, project.id);
    await purgeProject(session, project.id);
    await expect(session.database.projects.get(project.id)).resolves.toBeNull();
    await expect(purgeProject(session, project.id)).rejects.toBeInstanceOf(NotFoundError);
    expect(await listAssignmentsOfAsset(session, pump.id)).toHaveLength(1);
  });

  it('lists the trash and counts it', async () => {
    const { session, project, demo } = await openSession();
    await trashProject(session, project.id);
    await trashProject(session, demo.id);
    await expect(trashedProjectCount(session)).resolves.toBe(2);
    const page = await listTrashedProjects(session, { offset: 0, limit: 1 });
    expect(page.total).toBe(2);
    expect(page.items).toHaveLength(1);
  });

  it('counts only the live assets of a trashed project', async () => {
    const { session, project, motel } = await openSession();
    await trashProject(session, project.id);
    await expect(listTrashedProjects(session, { offset: 0, limit: 10 })).resolves.toMatchObject({
      items: [{ id: project.id, assetCount: 2 }],
    });
    await trashAsset(session, IDLE_CONTROL, motel.id);
    await expect(listTrashedProjects(session, { offset: 0, limit: 10 })).resolves.toMatchObject({
      items: [{ id: project.id, assetCount: 1 }],
    });
  });
});

describe('where a trashed project appears', () => {
  it('is out of the list and answers not_found on get', async () => {
    const { session, project, demo } = await openSession();
    await trashProject(session, project.id);
    const page = await listProjects(session, { offset: 0, limit: 10 });
    expect(page.items.map((item) => item.id)).toEqual([demo.id]);
    await expect(getProject(session, project.id)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('refuses every change and the member list with the fixed message', async () => {
    const { session, project, pump, motel } = await openSession();
    await trashProject(session, project.id);
    const key = { projectId: project.id, assetId: pump.id };
    await expect(updateProject(session, project.id, { name: 'X' })).rejects.toEqual(refusal(IN_TRASH));
    await expect(assignAsset(session, { projectId: project.id, assetId: motel.id })).rejects.toEqual(refusal(IN_TRASH));
    await expect(updateAssignment(session, key, { notes: 'x' })).rejects.toEqual(refusal(IN_TRASH));
    await expect(removeAssignment(session, key)).rejects.toEqual(refusal(IN_TRASH));
    await expect(listMembersOfProject(session, project.id, { offset: 0, limit: 10 })).rejects.toEqual(
      refusal(IN_TRASH),
    );
    await expect(session.database.projectAssets.get(key)).resolves.not.toBeNull();
  });

  it('leaves its assignments out of the asset', async () => {
    const { session, project, pump } = await openSession();
    await trashProject(session, project.id);
    const assignments = await listAssignmentsOfAsset(session, pump.id);
    expect(assignments.map((item) => item.projectId)).not.toContain(project.id);
    expect(assignments).toHaveLength(1);
  });

  it('keeps an unknown project as not_found on the use cases', async () => {
    const { session, pump } = await openSession();
    await expect(updateProject(session, UNKNOWN_ID, { name: 'X' })).rejects.toBeInstanceOf(NotFoundError);
    await expect(assignAsset(session, { projectId: UNKNOWN_ID, assetId: pump.id })).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(listMembersOfProject(session, UNKNOWN_ID, { offset: 0, limit: 10 })).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });
});

describe('emptyTrash with trashed projects', () => {
  it('purges them after files and assets and counts them', async () => {
    const { session, project, demo } = await openSession();
    await trashProject(session, project.id);
    await trashProject(session, demo.id);
    expect(await emptyTrash(session, IDLE_CONTROL)).toEqual({ purged: 2, failed: 0 });
    await expect(trashedProjectCount(session)).resolves.toBe(0);
  });

  it('counts a failed purge once and still tries the rest', async () => {
    const { session, project, demo } = await openSession();
    await trashProject(session, project.id);
    await trashProject(session, demo.id);
    const original = session.database.projects.purge.bind(session.database.projects);
    const purge = vi
      .spyOn(session.database.projects, 'purge')
      .mockImplementationOnce(async () => {
        throw new Error('disk');
      })
      .mockImplementation(original);
    expect(await emptyTrash(session, IDLE_CONTROL)).toEqual({ purged: 1, failed: 1 });
    expect(purge).toHaveBeenCalledTimes(2);
  });
});
