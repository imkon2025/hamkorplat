"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.purgeExpiredArchivedItems = exports.gradeWrittenSubmission = exports.submitAndGradeTest = exports.resetUserTempPassword = exports.createCenterUser = exports.createCenterAndAdmin = exports.recordLoginAttempt = exports.checkLoginLockout = void 0;
const crypto = __importStar(require("crypto"));
const app_1 = require("firebase-admin/app");
const auth_1 = require("firebase-admin/auth");
const firestore_1 = require("firebase-admin/firestore");
const https_1 = require("firebase-functions/v2/https");
const scheduler_1 = require("firebase-functions/v2/scheduler");
const REGION = 'us-central1';
const DATABASE_ID = process.env.FIRESTORE_DATABASE_ID || 'ai-studio-6de3e498-3069-428c-af46-7e42d6363b7c';
const BOOTSTRAP_SUPER_ADMIN_EMAIL = 'barotzodachat@gmail.com';
const LOCKOUT_THRESHOLD = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000;
const ARCHIVE_RETENTION_DAYS = 30;
const app = (0, app_1.getApps)().length ? (0, app_1.getApp)() : (0, app_1.initializeApp)();
const db = DATABASE_ID && DATABASE_ID !== '(default)' ? (0, firestore_1.getFirestore)(app, DATABASE_ID) : (0, firestore_1.getFirestore)(app);
const authAdmin = (0, auth_1.getAuth)(app);
// ---------------------------------------------------------------------------
// Helpers: Transliteration, Sanitization & Password Generation
// ---------------------------------------------------------------------------
const CYRILLIC_MAP = {
    а: 'a', б: 'b', в: 'v', г: 'g', ғ: 'gh', д: 'd', е: 'e', ё: 'yo',
    ж: 'zh', з: 'z', и: 'i', ӣ: 'i', й: 'y', к: 'k', қ: 'q', л: 'l',
    м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u',
    ӯ: 'u', ф: 'f', х: 'kh', ҳ: 'h', ц: 'ts', ч: 'ch', ҷ: 'j', ш: 'sh',
    щ: 'shch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};
function transliterate(input) {
    return input
        .trim()
        .toLowerCase()
        .split('')
        .map((ch) => CYRILLIC_MAP[ch] ?? ch)
        .join('');
}
function slugifyId(input, fallback = 'id', maxLen = 48) {
    const cleaned = transliterate(input)
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, maxLen);
    return cleaned || fallback;
}
function slugifyDomainLabel(input) {
    const cleaned = transliterate(input)
        .replace(/[^a-z0-9]+/g, '')
        .slice(0, 28);
    return cleaned || 'center';
}
function buildAutoLoginLocalPart(fullName) {
    const parts = transliterate(fullName)
        .replace(/[^a-z0-9\s]+/g, ' ')
        .trim()
        .split(/\s+/)
        .filter(Boolean);
    if (parts.length === 0)
        return 'user';
    if (parts.length === 1)
        return parts[0].slice(0, 28);
    return `${parts[0].slice(0, 16)}.${parts[1].slice(0, 16)}`;
}
function generateStrongTempPassword(length = 14) {
    const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    const lower = 'abcdefghijkmnopqrstuvwxyz';
    const digits = '23456789';
    const symbols = '!@#$%&*';
    const all = upper + lower + digits + symbols;
    const chars = [
        upper[crypto.randomInt(upper.length)],
        lower[crypto.randomInt(lower.length)],
        digits[crypto.randomInt(digits.length)],
        symbols[crypto.randomInt(symbols.length)],
    ];
    for (let i = chars.length; i < Math.max(12, length); i++) {
        chars.push(all[crypto.randomInt(all.length)]);
    }
    for (let i = chars.length - 1; i > 0; i--) {
        const j = crypto.randomInt(i + 1);
        const tmp = chars[i];
        chars[i] = chars[j];
        chars[j] = tmp;
    }
    return chars.join('');
}
function hashEmail(email) {
    return crypto.createHash('sha256').update(email.trim().toLowerCase()).digest('hex');
}
function isValidEmailFormat(email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}
async function verifySuperAdmin(request) {
    if (!request.auth) {
        throw new https_1.HttpsError('unauthenticated', 'Authentication is required.');
    }
    const uid = request.auth.uid;
    const userSnap = await db.collection('users').doc(uid).get();
    const profile = userSnap.data();
    const isBootstrapped = request.auth.token.email_verified === true &&
        request.auth.token.email === BOOTSTRAP_SUPER_ADMIN_EMAIL;
    if (!isBootstrapped && (!profile || profile.role !== 'super_admin' || profile.isActive !== true)) {
        throw new https_1.HttpsError('permission-denied', 'Super admin role required.');
    }
    return {
        uid,
        actorName: String(profile?.fullName || request.auth.token.name || request.auth.token.email || 'Super Admin'),
        actorRole: 'super_admin',
        centerId: String(profile?.centerId || 'global'),
    };
}
async function verifyAdminOrSuper(request) {
    if (!request.auth) {
        throw new https_1.HttpsError('unauthenticated', 'Authentication is required.');
    }
    const uid = request.auth.uid;
    const userSnap = await db.collection('users').doc(uid).get();
    const profile = userSnap.data();
    const isBootstrapped = request.auth.token.email_verified === true &&
        request.auth.token.email === BOOTSTRAP_SUPER_ADMIN_EMAIL;
    if (isBootstrapped || (profile && profile.role === 'super_admin' && profile.isActive === true)) {
        return {
            uid,
            actorName: String(profile?.fullName || request.auth.token.email || 'Super Admin'),
            actorRole: 'super_admin',
            centerId: String(profile?.centerId || 'global'),
        };
    }
    if (!profile || profile.role !== 'admin' || profile.isActive !== true) {
        throw new https_1.HttpsError('permission-denied', 'Center admin role required.');
    }
    const centerSnap = await db.collection('centers').doc(String(profile.centerId)).get();
    const centerData = centerSnap.data();
    if (!centerSnap.exists || !centerData || centerData.isActive !== true || centerData.archived === true) {
        throw new https_1.HttpsError('permission-denied', 'Your center is inactive.');
    }
    return {
        uid,
        actorName: String(profile.fullName || 'Admin'),
        actorRole: 'admin',
        centerId: String(profile.centerId),
    };
}
async function writeAuditLog(params) {
    const id = `log_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    await db.collection('auditLog').doc(id).set({
        id,
        centerId: params.centerId,
        actorUid: params.actorUid,
        actorName: params.actorName.slice(0, 120),
        actorRole: params.actorRole,
        action: params.action,
        entityType: params.entityType,
        entityId: params.entityId.slice(0, 128),
        entityName: params.entityName.slice(0, 200),
        details: (params.details || '').slice(0, 400),
        createdAt: firestore_1.FieldValue.serverTimestamp(),
    });
}
// ---------------------------------------------------------------------------
// 1. Login Lockout Guard (5 Failed Attempts -> 15 min Lockout)
// ---------------------------------------------------------------------------
exports.checkLoginLockout = (0, https_1.onCall)({ region: REGION }, async (request) => {
    const rawEmail = typeof request.data?.email === 'string' ? request.data.email.trim().toLowerCase() : '';
    if (!rawEmail || rawEmail.length > 150) {
        throw new https_1.HttpsError('invalid-argument', 'Valid email is required.');
    }
    const emailHash = hashEmail(rawEmail);
    const docSnap = await db.collection('login_lockouts').doc(emailHash).get();
    if (!docSnap.exists) {
        return { locked: false, failedAttempts: 0, remainingSeconds: 0 };
    }
    const data = docSnap.data() || {};
    const now = Date.now();
    const lockedUntil = typeof data.lockedUntil === 'number' ? data.lockedUntil : 0;
    if (lockedUntil > now) {
        return {
            locked: true,
            failedAttempts: Number(data.failedAttempts || LOCKOUT_THRESHOLD),
            lockedUntil,
            remainingSeconds: Math.ceil((lockedUntil - now) / 1000),
        };
    }
    return {
        locked: false,
        failedAttempts: Number(data.failedAttempts || 0),
        remainingSeconds: 0,
    };
});
exports.recordLoginAttempt = (0, https_1.onCall)({ region: REGION }, async (request) => {
    const rawEmail = typeof request.data?.email === 'string' ? request.data.email.trim().toLowerCase() : '';
    const success = request.data?.success === true;
    if (!rawEmail || rawEmail.length > 150) {
        throw new https_1.HttpsError('invalid-argument', 'Valid email is required.');
    }
    const emailHash = hashEmail(rawEmail);
    const ref = db.collection('login_lockouts').doc(emailHash);
    if (success) {
        // Only clear lockout if caller is genuinely signed in as that email
        if (!request.auth || (request.auth.token.email || '').toLowerCase() !== rawEmail) {
            throw new https_1.HttpsError('permission-denied', 'Authenticated matching user required to clear lockout.');
        }
        await ref.delete();
        return { locked: false, failedAttempts: 0, remainingSeconds: 0 };
    }
    const now = Date.now();
    const result = await db.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        const prev = snap.exists ? snap.data() || {} : {};
        const prevLockedUntil = typeof prev.lockedUntil === 'number' ? prev.lockedUntil : 0;
        const baseAttempts = prevLockedUntil > 0 && prevLockedUntil <= now ? 0 : Number(prev.failedAttempts || 0);
        const nextAttempts = baseAttempts + 1;
        const lockedUntil = nextAttempts >= LOCKOUT_THRESHOLD ? now + LOCKOUT_DURATION_MS : 0;
        tx.set(ref, {
            emailHash,
            failedAttempts: nextAttempts,
            lockedUntil,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        return {
            locked: lockedUntil > now,
            failedAttempts: nextAttempts,
            lockedUntil,
            remainingSeconds: lockedUntil > now ? Math.ceil((lockedUntil - now) / 1000) : 0,
        };
    });
    return result;
});
// ---------------------------------------------------------------------------
// 2. Super Admin: Create Center & Admin Account with Random Temp Password
// ---------------------------------------------------------------------------
exports.createCenterAndAdmin = (0, https_1.onCall)({ region: REGION }, async (request) => {
    const caller = await verifySuperAdmin(request);
    const centerName = typeof request.data?.centerName === 'string' ? request.data.centerName.trim() : '';
    const adminFullName = typeof request.data?.adminFullName === 'string' ? request.data.adminFullName.trim() : '';
    const adminEmail = typeof request.data?.adminEmail === 'string' ? request.data.adminEmail.trim().toLowerCase() : '';
    const adminPhone = typeof request.data?.adminPhone === 'string' ? request.data.adminPhone.trim().slice(0, 40) : '';
    const logoUrl = typeof request.data?.logoUrl === 'string' ? request.data.logoUrl.trim() : '';
    const rawCourses = Array.isArray(request.data?.courses) ? request.data.courses : ['English', 'Chinese', 'Korean', 'German', 'TOEFL'];
    const courses = rawCourses
        .map((c) => String(c || '').trim())
        .filter((c) => c.length >= 1 && c.length <= 60)
        .slice(0, 20);
    if (centerName.length < 2 || centerName.length > 120) {
        throw new https_1.HttpsError('invalid-argument', 'Center name must be between 2 and 120 characters.');
    }
    if (adminFullName.length < 2 || adminFullName.length > 120) {
        throw new https_1.HttpsError('invalid-argument', 'Admin full name must be between 2 and 120 characters.');
    }
    if (!isValidEmailFormat(adminEmail) || adminEmail.length > 150) {
        throw new https_1.HttpsError('invalid-argument', 'Valid admin email is required.');
    }
    if (logoUrl.length > 300000) {
        throw new https_1.HttpsError('invalid-argument', 'Logo exceeds maximum allowed size.');
    }
    const finalCourses = courses.length > 0 ? courses : ['English'];
    let centerId = slugifyId(centerName, `center_${Date.now()}`, 48);
    const existingCenter = await db.collection('centers').doc(centerId).get();
    if (existingCenter.exists) {
        centerId = `${centerId.slice(0, 36)}_${crypto.randomBytes(3).toString('hex')}`;
    }
    try {
        await authAdmin.getUserByEmail(adminEmail);
        throw new https_1.HttpsError('already-exists', 'A user with this email already exists.');
    }
    catch (err) {
        if (err instanceof https_1.HttpsError)
            throw err;
        const code = typeof err === 'object' && err !== null && 'code' in err ? String(err.code) : '';
        if (code && code !== 'auth/user-not-found') {
            throw new https_1.HttpsError('internal', 'Failed checking existing Auth user.');
        }
    }
    const tempPassword = generateStrongTempPassword(14);
    const createdAuthUser = await authAdmin.createUser({
        email: adminEmail,
        password: tempPassword,
        displayName: adminFullName,
        emailVerified: true,
    });
    try {
        const batch = db.batch();
        const centerPayload = {
            id: centerId,
            name: centerName,
            courses: finalCourses,
            isActive: true,
            adminEmail,
            archived: false,
            createdBy: caller.uid,
            createdAt: firestore_1.FieldValue.serverTimestamp(),
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        };
        if (logoUrl) {
            centerPayload.logoUrl = logoUrl;
        }
        batch.set(db.collection('centers').doc(centerId), centerPayload);
        batch.set(db.collection('users').doc(createdAuthUser.uid), {
            uid: createdAuthUser.uid,
            email: adminEmail,
            fullName: adminFullName,
            phone: adminPhone,
            role: 'admin',
            centerId,
            isActive: true,
            mustChangePassword: true,
            language: 'tj',
            createdAt: firestore_1.FieldValue.serverTimestamp(),
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        await batch.commit();
        await writeAuditLog({
            centerId,
            actorUid: caller.uid,
            actorName: caller.actorName,
            actorRole: caller.actorRole,
            action: 'create_center',
            entityType: 'center',
            entityId: centerId,
            entityName: centerName,
            details: `Admin: ${adminFullName} (${adminEmail})`,
        });
        // Return temporary password ONCE; never persist or log it
        return {
            centerId,
            adminUid: createdAuthUser.uid,
            email: adminEmail,
            tempPassword,
        };
    }
    catch (err) {
        await authAdmin.deleteUser(createdAuthUser.uid).catch(() => undefined);
        throw err;
    }
});
// ---------------------------------------------------------------------------
// 3. Admin: Create Teacher or Student (Optional Email -> @center.hamkor.tj)
// ---------------------------------------------------------------------------
exports.createCenterUser = (0, https_1.onCall)({ region: REGION }, async (request) => {
    const caller = await verifyAdminOrSuper(request);
    const role = request.data?.role === 'teacher' || request.data?.role === 'student' ? request.data.role : null;
    if (!role) {
        throw new https_1.HttpsError('invalid-argument', 'Role must be teacher or student.');
    }
    // Strictly enforce caller's own centerId when caller is center admin
    const requestedCenterId = typeof request.data?.centerId === 'string' ? request.data.centerId.trim() : '';
    const targetCenterId = caller.actorRole === 'admin' ? caller.centerId : requestedCenterId;
    if (!targetCenterId || targetCenterId === 'global') {
        throw new https_1.HttpsError('invalid-argument', 'Valid centerId is required.');
    }
    const centerSnap = await db.collection('centers').doc(targetCenterId).get();
    const centerData = centerSnap.data();
    if (!centerSnap.exists || !centerData || centerData.isActive !== true || centerData.archived === true) {
        throw new https_1.HttpsError('failed-precondition', 'Target center is not active.');
    }
    const fullName = typeof request.data?.fullName === 'string' ? request.data.fullName.trim() : '';
    const phone = typeof request.data?.phone === 'string' ? request.data.phone.trim().slice(0, 40) : '';
    const suppliedEmail = typeof request.data?.email === 'string' ? request.data.email.trim().toLowerCase() : '';
    if (fullName.length < 2 || fullName.length > 120) {
        throw new https_1.HttpsError('invalid-argument', 'Full name must be between 2 and 120 characters.');
    }
    let finalEmail = suppliedEmail;
    if (finalEmail) {
        if (!isValidEmailFormat(finalEmail) || finalEmail.length > 150) {
            throw new https_1.HttpsError('invalid-argument', 'Invalid email format.');
        }
        try {
            await authAdmin.getUserByEmail(finalEmail);
            throw new https_1.HttpsError('already-exists', 'This email is already registered.');
        }
        catch (err) {
            if (err instanceof https_1.HttpsError)
                throw err;
            const code = typeof err === 'object' && err !== null && 'code' in err ? String(err.code) : '';
            if (code && code !== 'auth/user-not-found') {
                throw new https_1.HttpsError('internal', 'Failed checking email availability.');
            }
        }
    }
    else {
        const baseLocal = buildAutoLoginLocalPart(fullName);
        const domain = `${slugifyDomainLabel(String(centerData.name || targetCenterId))}.hamkor.tj`;
        let candidate = `${baseLocal}@${domain}`;
        for (let attempt = 0; attempt < 15; attempt++) {
            try {
                await authAdmin.getUserByEmail(candidate);
                const suffix = attempt < 5 ? String(attempt + 2) : String(crypto.randomInt(100, 999));
                candidate = `${baseLocal}${suffix}@${domain}`;
            }
            catch {
                finalEmail = candidate;
                break;
            }
        }
        if (!finalEmail) {
            finalEmail = `${baseLocal}.${crypto.randomBytes(2).toString('hex')}@${domain}`;
        }
    }
    // Validate teacher/student specific inputs before creating Auth account
    let groupData = null;
    let groupId = '';
    let teacherCourses = [];
    if (role === 'student') {
        groupId = typeof request.data?.groupId === 'string' ? request.data.groupId.trim() : '';
        if (!groupId) {
            throw new https_1.HttpsError('invalid-argument', 'Group selection is required for students.');
        }
        const groupSnap = await db.collection('groups').doc(groupId).get();
        if (!groupSnap.exists) {
            throw new https_1.HttpsError('not-found', 'Selected group not found.');
        }
        groupData = groupSnap.data() || null;
        if (!groupData || groupData.centerId !== targetCenterId || groupData.archived === true) {
            throw new https_1.HttpsError('permission-denied', 'Group does not belong to your active center.');
        }
    }
    else {
        const rawCourses = Array.isArray(request.data?.courses) ? request.data.courses : ['English'];
        teacherCourses = rawCourses
            .map((c) => String(c || '').trim())
            .filter((c) => c.length >= 1 && c.length <= 60)
            .slice(0, 10);
        if (teacherCourses.length === 0) {
            teacherCourses = [String(centerData.courses?.[0] || 'English')];
        }
    }
    const tempPassword = generateStrongTempPassword(14);
    const createdAuthUser = await authAdmin.createUser({
        email: finalEmail,
        password: tempPassword,
        displayName: fullName,
        emailVerified: true,
    });
    const recordId = `${role}_${slugifyId(fullName, 'user', 24)}_${Date.now().toString(36)}`;
    try {
        const batch = db.batch();
        if (role === 'teacher') {
            batch.set(db.collection('teachers').doc(recordId), {
                id: recordId,
                centerId: targetCenterId,
                uid: createdAuthUser.uid,
                fullName,
                email: finalEmail,
                phone,
                courses: teacherCourses,
                isActive: true,
                archived: false,
                createdAt: firestore_1.FieldValue.serverTimestamp(),
                updatedAt: firestore_1.FieldValue.serverTimestamp(),
            });
        }
        else if (groupData) {
            batch.set(db.collection('students').doc(recordId), {
                id: recordId,
                centerId: targetCenterId,
                uid: createdAuthUser.uid,
                fullName,
                email: finalEmail,
                phone,
                groupId,
                groupName: String(groupData.name || ''),
                course: String(groupData.course || ''),
                teacherUid: String(groupData.teacherUid || ''),
                isActive: true,
                archived: false,
                createdAt: firestore_1.FieldValue.serverTimestamp(),
                updatedAt: firestore_1.FieldValue.serverTimestamp(),
            });
        }
        batch.set(db.collection('users').doc(createdAuthUser.uid), {
            uid: createdAuthUser.uid,
            email: finalEmail,
            fullName,
            phone,
            role,
            centerId: targetCenterId,
            isActive: true,
            mustChangePassword: true,
            linkedRecordId: recordId,
            language: 'tj',
            createdAt: firestore_1.FieldValue.serverTimestamp(),
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        await batch.commit();
        await writeAuditLog({
            centerId: targetCenterId,
            actorUid: caller.uid,
            actorName: caller.actorName,
            actorRole: caller.actorRole,
            action: 'create_user',
            entityType: role,
            entityId: recordId,
            entityName: fullName,
            details: finalEmail,
        });
        return {
            uid: createdAuthUser.uid,
            email: finalEmail,
            recordId,
            tempPassword,
        };
    }
    catch (err) {
        await authAdmin.deleteUser(createdAuthUser.uid).catch(() => undefined);
        throw err;
    }
});
// ---------------------------------------------------------------------------
// 4. Admin: Reset User Temporary Password («Пароли нав»)
// ---------------------------------------------------------------------------
exports.resetUserTempPassword = (0, https_1.onCall)({ region: REGION }, async (request) => {
    const caller = await verifyAdminOrSuper(request);
    const targetUid = typeof request.data?.targetUid === 'string' ? request.data.targetUid.trim() : '';
    if (!targetUid) {
        throw new https_1.HttpsError('invalid-argument', 'Target user UID is required.');
    }
    const targetSnap = await db.collection('users').doc(targetUid).get();
    const targetUser = targetSnap.data();
    if (!targetSnap.exists || !targetUser) {
        throw new https_1.HttpsError('not-found', 'User account not found.');
    }
    if (caller.actorRole === 'admin') {
        if (targetUser.centerId !== caller.centerId) {
            throw new https_1.HttpsError('permission-denied', 'Cannot reset password for a user from another center.');
        }
        if (targetUser.role !== 'teacher' && targetUser.role !== 'student') {
            throw new https_1.HttpsError('permission-denied', 'Center admins may only reset teacher and student passwords.');
        }
    }
    else if (targetUser.role === 'super_admin' && targetUid !== caller.uid) {
        throw new https_1.HttpsError('permission-denied', 'Cannot reset another super admin password here.');
    }
    const tempPassword = generateStrongTempPassword(14);
    await authAdmin.updateUser(targetUid, { password: tempPassword });
    await db.collection('users').doc(targetUid).update({
        mustChangePassword: true,
        updatedAt: firestore_1.FieldValue.serverTimestamp(),
    });
    await writeAuditLog({
        centerId: String(targetUser.centerId || caller.centerId),
        actorUid: caller.uid,
        actorName: caller.actorName,
        actorRole: caller.actorRole,
        action: 'reset_password',
        entityType: targetUser.role === 'teacher' ? 'teacher' : targetUser.role === 'student' ? 'student' : 'user',
        entityId: targetUid,
        entityName: String(targetUser.fullName || targetUser.email || targetUid),
    });
    return {
        tempPassword,
        email: String(targetUser.email || ''),
        fullName: String(targetUser.fullName || ''),
    };
});
exports.submitAndGradeTest = (0, https_1.onCall)({ region: REGION }, async (request) => {
    if (!request.auth) {
        throw new https_1.HttpsError('unauthenticated', 'Authentication is required.');
    }
    const uid = request.auth.uid;
    const testId = typeof request.data?.testId === 'string' ? request.data.testId.trim() : '';
    const timeSpentSeconds = typeof request.data?.timeSpentSeconds === 'number' && Number.isFinite(request.data.timeSpentSeconds)
        ? Math.max(0, Math.min(10800, Math.round(request.data.timeSpentSeconds)))
        : 0;
    const rawAnswers = Array.isArray(request.data?.answers) ? request.data.answers : [];
    if (!testId) {
        throw new https_1.HttpsError('invalid-argument', 'testId is required.');
    }
    const userSnap = await db.collection('users').doc(uid).get();
    const userProfile = userSnap.data();
    if (!userSnap.exists || !userProfile || userProfile.role !== 'student' || userProfile.isActive !== true) {
        throw new https_1.HttpsError('permission-denied', 'Only active students may submit tests.');
    }
    const centerId = String(userProfile.centerId || '');
    const centerSnap = await db.collection('centers').doc(centerId).get();
    const centerData = centerSnap.data();
    if (!centerSnap.exists || !centerData || centerData.isActive !== true || centerData.archived === true) {
        throw new https_1.HttpsError('permission-denied', 'Center is inactive.');
    }
    let studentSnap = userProfile.linkedRecordId
        ? await db.collection('students').doc(String(userProfile.linkedRecordId)).get()
        : null;
    if (!studentSnap || !studentSnap.exists) {
        const q = await db
            .collection('students')
            .where('centerId', '==', centerId)
            .where('uid', '==', uid)
            .limit(1)
            .get();
        studentSnap = q.empty ? null : q.docs[0];
    }
    if (!studentSnap || !studentSnap.exists) {
        throw new https_1.HttpsError('not-found', 'Student record not found.');
    }
    const studentData = studentSnap.data();
    if (studentData.archived === true || studentData.isActive === false) {
        throw new https_1.HttpsError('permission-denied', 'Student account is inactive.');
    }
    const testSnap = await db.collection('tests').doc(testId).get();
    if (!testSnap.exists) {
        throw new https_1.HttpsError('not-found', 'Test not found.');
    }
    const testData = testSnap.data();
    if (testData.centerId !== centerId ||
        testData.archived === true ||
        testData.isPublished !== true ||
        (testData.status && testData.status !== 'published')) {
        throw new https_1.HttpsError('permission-denied', 'Test is not available.');
    }
    const assignedToStudent = testData.groupId === 'all'
        ? testData.course === studentData.course
        : testData.groupId === studentData.groupId;
    if (!assignedToStudent) {
        throw new https_1.HttpsError('permission-denied', 'Test is not assigned to your group.');
    }
    const submissionId = `${uid}_${testId}`;
    const submissionRef = db.collection('test_submissions').doc(submissionId);
    const existingSub = await submissionRef.get();
    if (existingSub.exists) {
        throw new https_1.HttpsError('already-exists', 'You have already submitted this test.');
    }
    const keySnap = await db.collection('test_answer_keys').doc(testId).get();
    if (!keySnap.exists) {
        throw new https_1.HttpsError('failed-precondition', 'Answer key not configured for this test.');
    }
    const keyData = keySnap.data();
    const keyAnswers = Array.isArray(keyData.answers) ? keyData.answers : [];
    const questions = Array.isArray(testData.questions) ? testData.questions : [];
    const answerMap = new Map();
    for (const item of rawAnswers) {
        if (item && typeof item.questionId === 'string') {
            answerMap.set(item.questionId, item);
        }
    }
    let autoScore = 0;
    let maxScore = 0;
    let hasWritten = false;
    const gradedAnswers = questions.map((q) => {
        const qId = String(q.id || '');
        const qType = q.type === 'written' ? 'written' : 'mcq';
        const qPoints = typeof q.points === 'number' && q.points > 0 ? q.points : 10;
        const options = Array.isArray(q.options) ? q.options.map((o) => String(o ?? '')) : [];
        maxScore += qPoints;
        const studentAns = answerMap.get(qId);
        const keyItem = keyAnswers.find((k) => String(k.questionId) === qId);
        if (qType === 'mcq') {
            const selectedIdx = typeof studentAns?.selectedIndex === 'number' && Number.isInteger(studentAns.selectedIndex)
                ? studentAns.selectedIndex
                : null;
            const correctIdx = typeof keyItem?.correctIndex === 'number' && Number.isInteger(keyItem.correctIndex)
                ? keyItem.correctIndex
                : null;
            const isCorrect = selectedIdx !== null && correctIdx !== null && selectedIdx === correctIdx;
            const pointsAwarded = isCorrect ? qPoints : 0;
            autoScore += pointsAwarded;
            const correctAnswerText = correctIdx !== null && correctIdx >= 0 && correctIdx < options.length ? options[correctIdx] : '';
            return {
                questionId: qId,
                selectedIndex: selectedIdx,
                isCorrect,
                pointsAwarded,
                correctIndex: correctIdx,
                correctAnswerText,
            };
        }
        hasWritten = true;
        const writtenText = typeof studentAns?.writtenText === 'string' ? studentAns.writtenText.trim().slice(0, 2000) : '';
        const sampleAnswer = typeof keyItem?.sampleAnswer === 'string' ? keyItem.sampleAnswer : '';
        return {
            questionId: qId,
            writtenText,
            isCorrect: null,
            pointsAwarded: 0,
            sampleAnswer,
        };
    });
    const safeMaxScore = Math.max(1, maxScore);
    const percentage = Math.min(100, Math.max(0, Math.round((autoScore / safeMaxScore) * 100)));
    const status = hasWritten ? 'pending_review' : 'graded';
    const payload = {
        id: submissionId,
        centerId,
        testId,
        testTitle: String(testData.title || ''),
        course: String(testData.course || studentData.course || ''),
        groupId: String(studentData.groupId || ''),
        studentId: studentSnap.id,
        studentUid: uid,
        studentName: String(studentData.fullName || userProfile.fullName || ''),
        teacherUid: String(testData.teacherUid || ''),
        answers: gradedAnswers,
        autoScore,
        manualScore: 0,
        totalScore: autoScore,
        maxScore: safeMaxScore,
        percentage,
        timeSpentSeconds,
        status,
        archived: false,
        submittedAt: firestore_1.FieldValue.serverTimestamp(),
        ...(status === 'graded' ? { gradedAt: firestore_1.FieldValue.serverTimestamp() } : {}),
    };
    await submissionRef.set(payload);
    return {
        id: submissionId,
        autoScore,
        totalScore: autoScore,
        maxScore: safeMaxScore,
        percentage,
        status,
    };
});
// ---------------------------------------------------------------------------
// 6. Teacher / Admin: Grade Written Answers on Submission
// ---------------------------------------------------------------------------
exports.gradeWrittenSubmission = (0, https_1.onCall)({ region: REGION }, async (request) => {
    if (!request.auth) {
        throw new https_1.HttpsError('unauthenticated', 'Authentication is required.');
    }
    const uid = request.auth.uid;
    const submissionId = typeof request.data?.submissionId === 'string' ? request.data.submissionId.trim() : '';
    const writtenScores = typeof request.data?.writtenScores === 'object' && request.data.writtenScores !== null
        ? request.data.writtenScores
        : {};
    if (!submissionId) {
        throw new https_1.HttpsError('invalid-argument', 'submissionId is required.');
    }
    const userSnap = await db.collection('users').doc(uid).get();
    const profile = userSnap.data();
    const isBootstrapped = request.auth.token.email_verified === true &&
        request.auth.token.email === BOOTSTRAP_SUPER_ADMIN_EMAIL;
    const subRef = db.collection('test_submissions').doc(submissionId);
    const subSnap = await subRef.get();
    if (!subSnap.exists) {
        throw new https_1.HttpsError('not-found', 'Submission not found.');
    }
    const subData = subSnap.data();
    const isSuper = isBootstrapped || (profile?.role === 'super_admin' && profile?.isActive === true);
    const isCenterAdmin = profile?.role === 'admin' && profile?.isActive === true && profile?.centerId === subData.centerId;
    const isOwningTeacher = profile?.role === 'teacher' &&
        profile?.isActive === true &&
        profile?.centerId === subData.centerId &&
        subData.teacherUid === uid;
    if (!isSuper && !isCenterAdmin && !isOwningTeacher) {
        throw new https_1.HttpsError('permission-denied', 'Not authorized to grade this submission.');
    }
    const testSnap = await db.collection('tests').doc(String(subData.testId)).get();
    const questions = Array.isArray(testSnap.data()?.questions) ? testSnap.data().questions : [];
    let manualScore = 0;
    const existingAnswers = Array.isArray(subData.answers) ? subData.answers : [];
    const updatedAnswers = existingAnswers.map((ans) => {
        const qId = String(ans.questionId || '');
        const question = questions.find((q) => String(q.id) === qId);
        if (!question || question.type !== 'written') {
            return ans;
        }
        const maxQPoints = typeof question.points === 'number' && question.points > 0 ? question.points : 10;
        const rawPts = Number(writtenScores[qId] ?? ans.pointsAwarded ?? 0);
        const clampedPts = Number.isFinite(rawPts) ? Math.max(0, Math.min(maxQPoints, rawPts)) : 0;
        manualScore += clampedPts;
        return {
            ...ans,
            pointsAwarded: clampedPts,
            isCorrect: clampedPts > 0,
        };
    });
    const autoScore = Number(subData.autoScore || 0);
    const totalScore = autoScore + manualScore;
    const maxScore = Math.max(1, Number(subData.maxScore || 1));
    const percentage = Math.min(100, Math.max(0, Math.round((totalScore / maxScore) * 100)));
    await subRef.update({
        answers: updatedAnswers,
        manualScore,
        totalScore,
        percentage,
        status: 'graded',
        gradedAt: firestore_1.FieldValue.serverTimestamp(),
    });
    return { success: true, manualScore, totalScore, percentage };
});
// ---------------------------------------------------------------------------
// 7. Scheduled Function: Permanently Purge Archived Items Older Than 30 Days
// ---------------------------------------------------------------------------
const ARCHIVABLE_COLLECTIONS = [
    'centers',
    'teachers',
    'groups',
    'students',
    'attendance',
    'grades',
    'journal_entries',
    'tests',
    'test_answer_keys',
    'test_submissions',
];
exports.purgeExpiredArchivedItems = (0, scheduler_1.onSchedule)({
    region: REGION,
    schedule: 'every 24 hours',
}, async () => {
    const cutoff = firestore_1.Timestamp.fromMillis(Date.now() - ARCHIVE_RETENTION_DAYS * 24 * 60 * 60 * 1000);
    let totalPurged = 0;
    for (const colName of ARCHIVABLE_COLLECTIONS) {
        const snap = await db
            .collection(colName)
            .where('archived', '==', true)
            .where('deletedAt', '<=', cutoff)
            .limit(400)
            .get();
        if (snap.empty)
            continue;
        const batch = db.batch();
        for (const docSnap of snap.docs) {
            const data = docSnap.data();
            batch.delete(docSnap.ref);
            totalPurged += 1;
            if ((colName === 'teachers' || colName === 'students') && typeof data.uid === 'string' && data.uid) {
                const linkedUid = data.uid;
                batch.delete(db.collection('users').doc(linkedUid));
                await authAdmin.deleteUser(linkedUid).catch(() => undefined);
            }
        }
        await batch.commit();
    }
    if (totalPurged > 0) {
        await writeAuditLog({
            centerId: 'global',
            actorUid: 'system_scheduler',
            actorName: 'Auto Purge (30d)',
            actorRole: 'super_admin',
            action: 'delete',
            entityType: 'center',
            entityId: 'scheduled_purge',
            entityName: 'Archived items > 30 days',
            details: `Purged ${totalPurged} expired archived documents.`,
        });
    }
});
//# sourceMappingURL=index.js.map