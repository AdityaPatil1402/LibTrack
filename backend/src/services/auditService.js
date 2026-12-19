// Security events go to the server log. Never log credentials or request bodies.
export async function recordAudit({category,action,actorUserId,targetId}) {
  console.info(JSON.stringify({time:new Date(),category,action,actorUserId,targetId}));
}
export const recordAuditSafe = recordAudit;
