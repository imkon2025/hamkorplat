import { doc, Firestore, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { AuditAction, AuditEntityType, UserAccount } from '../types';

export async function logAuditEvent(params: {
  actor: Pick<UserAccount, 'uid' | 'fullName' | 'role'>;
  centerId: string;
  action: AuditAction;
  entityType: AuditEntityType;
  entityId: string;
  entityName: string;
  details?: string;
  targetDb?: Firestore;
}): Promise<void> {
  try {
    const randomPart = Math.random().toString(36).slice(2, 8);
    const id = `log_${Date.now()}_${randomPart}`;
    const targetFirestore = params.targetDb ?? db;
    await setDoc(doc(targetFirestore, 'auditLog', id), {
      id,
      centerId: params.centerId || 'global',
      actorUid: params.actor.uid,
      actorName: (params.actor.fullName || 'User').slice(0, 120),
      actorRole: params.actor.role,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId.slice(0, 128),
      entityName: (params.entityName || params.entityId).slice(0, 200),
      ...(params.details ? { details: params.details.slice(0, 400) } : {}),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    // Audit logging must not crash UI transitions if Firestore rejects a redundant event
    console.warn('Audit log write skipped:', err);
  }
}

export function daysRemainingUntilPurge(deletedAt: unknown): number {
  if (!deletedAt) return 30;
  let ms = 0;
  if (typeof deletedAt === 'object' && deletedAt !== null && 'toDate' in deletedAt) {
    ms = (deletedAt as { toDate: () => Date }).toDate().getTime();
  } else if (deletedAt instanceof Date) {
    ms = deletedAt.getTime();
  } else if (typeof deletedAt === 'number') {
    ms = deletedAt;
  }
  if (!ms) return 30;
  const elapsedDays = Math.floor((Date.now() - ms) / (24 * 60 * 60 * 1000));
  return Math.max(0, 30 - elapsedDays);
}
