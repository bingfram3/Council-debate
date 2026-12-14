const crypto = require('node:crypto');
const { callRoleProvider } = require('../intelligence/role-manager');

function now() {
  return new Date().toISOString();
}

function dependencyMap(subtasks) {
  return new Map(subtasks.map(subtask => [subtask.id, subtask.dependencies || []]));
}

const CRITICALITY_ORDER = { critical: 4, high: 3, medium: 2, low: 1 };

async function scheduleSubtasks({
  db,
  jobId,
  subtasks,
  providers,
  rolePlan,
  providerManager,
  ensureActive,
  callProvider,
  createStage,
  finishStage,
  emit
}) {
  if (!subtasks.length) return [];
  const dependencies = dependencyMap(subtasks);
  const results = new Map();
  const active = new Set();
  const completed = new Set();
  const failed = new Set();

  async function runSubtask(subtask) {
    await ensureActive();
    const role = subtask.assignedRoles?.[0] || 'implementer';
    const providerId = rolePlan.assignments?.[role]?.providerId || providers[0];
    const stageId = createStage(db, jobId, 'subtask', role, providerId);
    try {
      const roleCall = await callRoleProvider({
        rolePlan,
        role,
        fallbackProviderId: providers[0],
        callProvider: candidateProviderId => callProvider(providerManager, candidateProviderId, {
          system: `You are the ${role} responsible for this subtask. Return a concise actionable result.`,
          user: `SUBTASK:\n${subtask.description}\nACCEPTANCE CRITERIA:\n${JSON.stringify(subtask.acceptanceCriteria)}
DEPENDENCY RESULTS:\n${JSON.stringify(subtask.dependencies.map(id => results.get(id) || null))}`,
          temperature: 0.2,
          timeoutMs: 45000
        }, db, jobId, stageId),
        db,
        jobId,
        stageType: 'subtask'
      });
      db.prepare('UPDATE stages SET provider_id=? WHERE id=?').run(roleCall.providerId, stageId);
      const response = roleCall.response;
      const result = response.text.trim();
      finishStage(db, stageId, 'succeeded', { output: result });
      db.prepare(`
        UPDATE subtasks SET status='succeeded', result_ref=?, finished_at=? WHERE id=? AND job_id=?
      `).run(stageId, now(), subtask.id, jobId);
      emit(db, jobId, 'subtask.completed', { subtaskId: subtask.id, role, stageId });
      results.set(subtask.id, result);
      completed.add(subtask.id);
    } catch (error) {
      finishStage(db, stageId, 'failed', null, { code: error.code || 'STAGE_FAILED', message: error.message });
      db.prepare(`
        UPDATE subtasks SET status='failed', result_ref=?, finished_at=? WHERE id=? AND job_id=?
      `).run(stageId, now(), subtask.id, jobId);
      failed.add(subtask.id);
      emit(db, jobId, 'subtask.failed', { subtaskId: subtask.id, role, message: error.message });
    }
  }

  const pending = new Set(subtasks.map(subtask => subtask.id));
  while (pending.size || active.size) {
    const ready = subtasks.filter(subtask =>
      pending.has(subtask.id) &&
      (dependencies.get(subtask.id) || []).every(id => completed.has(id))
    ).sort((left, right) =>
      (CRITICALITY_ORDER[right.criticality] || 0) - (CRITICALITY_ORDER[left.criticality] || 0) ||
      (left.priority || 5) - (right.priority || 5)
    );
    for (const subtask of ready) {
      pending.delete(subtask.id);
      const promise = runSubtask(subtask).finally(() => active.delete(promise));
      active.add(promise);
      if (active.size >= 2) break;
    }
    if (active.size) {
      await Promise.race(active);
      continue;
    }
    if (pending.size) {
      const blocked = [...pending].filter(id => !failed.has(id));
      if (blocked.length) {
        for (const id of blocked) {
          db.prepare(`
            UPDATE subtasks
            SET status='blocked', integration_status='blocked', finished_at=? WHERE id=? AND job_id=?
          `)
            .run(now(), id, jobId);
        }
        emit(db, jobId, 'subtask.blocked', {
          subtaskIds: blocked,
          reason: 'Dependency cycle or failed prerequisite.'
        });
      }
      break;
    }
  }
  for (const id of completed) {
    db.prepare("UPDATE subtasks SET integration_status='ready' WHERE id=? AND job_id=?")
      .run(id, jobId);
  }
  return [...completed].map(id => ({ id, result: results.get(id) }));
}

module.exports = { scheduleSubtasks };
