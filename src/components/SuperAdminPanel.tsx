import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  Firestore,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { multiFactor } from 'firebase/auth';
import {
  AlertCircle,
  Archive,
  ArchiveRestore,
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  Database,
  Eye,
  EyeOff,
  FileSpreadsheet,
  HardDrive,
  History,
  ImagePlus,
  KeyRound,
  Lock,
  Plus,
  Power,
  RefreshCw,
  Search,
  Shield,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  auth,
  buildFirestoreErrorInfo,
  db,
  FIREBASE_PROJECT_ID,
  formatFirebaseErrorMessage,
  generateStrongPassword,
  getCenterDb,
  normalizeAuthIdentifier,
  OperationType,
} from '../firebase';
import {
  AttendanceRecord,
  AuditLogEntry,
  AuthInvite,
  BLUEPRINT_LIMITS,
  Center,
  DEFAULT_COURSES,
  GradeRecord,
  Group,
  StorageMode,
  Student,
  Teacher,
  TestSubmission,
  UserAccount,
} from '../types';
import { DEMO_DEFAULT_PASSWORD, seedCambridgeDemoData } from '../utils/demoData';
import { HamkorLogo } from './HamkorLogo';
import { useTranslation } from '../i18n/LanguageContext';
import {
  assignCenterAdminDirect,
  changeUserPasswordBySuperAdmin,
  connectCenterDedicatedDb,
  createCenterAndAdminDirect,
  regenerateCenterActivationCode,
  testDedicatedDbConnection,
} from '../services/centerService';
import { daysRemainingUntilPurge, logAuditEvent } from '../utils/auditLog';
import { formatLocalDateTime, toTimestampMillis } from '../utils/date';
import { TempPasswordModal } from './TempPasswordModal';
import { ConfirmArchiveModal } from './ConfirmArchiveModal';
import { SuperAdminTotpEnrollView } from './SuperAdminAuthView';
import { exportCenterFullArchiveToExcel } from '../utils/excelExport';
import { SuperAdminAiView } from './SuperAdminAiView';
import { UnderDevelopmentView } from './UnderDevelopmentView';
import { FEATURE_FLAGS } from '../config/featureFlags';

interface SuperAdminPanelProps {
  currentUser: UserAccount;
  onEnterCenterAdmin: (center: Center) => void;
}

type SuperTab = 'centers' | 'super_ai' | 'archive' | 'audit';

async function compressLogoFileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('File read failed'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image'));
      img.onload = () => {
        const maxDim = 256;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas unavailable'));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        const pngUrl = canvas.toDataURL('image/png');
        if (pngUrl.length <= 220000) {
          resolve(pngUrl);
          return;
        }
        const jpgUrl = canvas.toDataURL('image/jpeg', 0.82);
        resolve(jpgUrl.slice(0, BLUEPRINT_LIMITS.LOGO_URL_MAX));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

function formatAuditTime(ts: unknown): string {
  return formatLocalDateTime(ts);
}

export function SuperAdminPanel({
  currentUser,
  onEnterCenterAdmin,
}: SuperAdminPanelProps) {
  const { t } = useTranslation();
  const [activeTab, setActiveTab] = useState<SuperTab>('centers');

  const [centers, setCenters] = useState<Center[]>([]);
  const [allUsers, setAllUsers] = useState<UserAccount[]>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [teachers, setTeachers] = useState<Teacher[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [invites, setInvites] = useState<AuthInvite[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const noPermissionRef = useRef(t.errors.noPermission);
  noPermissionRef.current = t.errors.noPermission;

  // Create Center + Admin 2-Step Wizard
  const [showCreateCenter, setShowCreateCenter] = useState(false);
  const [wizardStep, setWizardStep] = useState<1 | 2>(1);
  const [centerName, setCenterName] = useState('');
  const [coursesInput, setCoursesInput] = useState(DEFAULT_COURSES.join(', '));
  const [logoUrl, setLogoUrl] = useState('');
  const [newAdminFullName, setNewAdminFullName] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminPhone, setNewAdminPhone] = useState('');
  const [newAdminPassword, setNewAdminPassword] = useState(() => generateStrongPassword(12));
  const [showNewAdminPass, setShowNewAdminPass] = useState(false);
  const [newAdminMustChangePass, setNewAdminMustChangePass] = useState(true);

  // Step 2: Dedicated DB connection state
  const [wizardStorageMode, setWizardStorageMode] = useState<StorageMode>('shared');
  const [dedProjectId, setDedProjectId] = useState('');
  const [dedApiKey, setDedApiKey] = useState('');
  const [dedDatabaseId, setDedDatabaseId] = useState('(default)');
  const [dedAuthDomain, setDedAuthDomain] = useState('');
  const [dedAppId, setDedAppId] = useState('');
  const [dedServiceAccountJson, setDedServiceAccountJson] = useState('');
  const [testingDedDb, setTestingDedDb] = useState(false);
  const [dedTestResult, setDedTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const [savingCenter, setSavingCenter] = useState(false);
  const [centerModalError, setCenterModalError] = useState<string | null>(null);

  // Connect / Update Dedicated DB for existing center
  const [dbModalCenter, setDbModalCenter] = useState<Center | null>(null);
  const [editDedProjectId, setEditDedProjectId] = useState('');
  const [editDedApiKey, setEditDedApiKey] = useState('');
  const [editDedDatabaseId, setEditDedDatabaseId] = useState('(default)');
  const [editDedAuthDomain, setEditDedAuthDomain] = useState('');
  const [editDedAppId, setEditDedAppId] = useState('');
  const [editDedServiceAccountJson, setEditDedServiceAccountJson] = useState('');
  const [editTestingDedDb, setEditTestingDedDb] = useState(false);
  const [editDedTestResult, setEditDedTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [savingEditDb, setSavingEditDb] = useState(false);
  const [editDbError, setEditDbError] = useState<string | null>(null);

  // Assign additional admin modal
  const [adminModalCenter, setAdminModalCenter] = useState<Center | null>(null);
  const [adminFullName, setAdminFullName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPhone, setAdminPhone] = useState('');
  const [adminPasswordInput, setAdminPasswordInput] = useState('');
  const [showAssignAdminPass, setShowAssignAdminPass] = useState(false);
  const [adminUidInput, setAdminUidInput] = useState('');
  const [savingAdmin, setSavingAdmin] = useState(false);
  const [adminModalError, setAdminModalError] = useState<string | null>(null);

  // Center Users & Passwords modal
  const [usersModalCenter, setUsersModalCenter] = useState<Center | null>(null);
  const [usersModalSearch, setUsersModalSearch] = useState('');

  // Change Password modal (any user in center)
  const [passwordModalUser, setPasswordModalUser] = useState<UserAccount | null>(null);
  const [newUserPassword, setNewUserPassword] = useState('');
  const [showUserPassInput, setShowUserPassInput] = useState(false);
  const [mustChangeOnNextLogin, setMustChangeOnNextLogin] = useState(true);
  const [savingUserPassword, setSavingUserPassword] = useState(false);
  const [passwordModalError, setPasswordModalError] = useState<string | null>(null);

  // One-time Credentials / Activation Code modal
  const [tempPwdModal, setTempPwdModal] = useState<{
    fullName?: string;
    email?: string;
    tempPassword?: string;
    activationCode?: string;
    activationExpiresAtLabel?: string;
  } | null>(null);

  // Archive & permanent delete confirm modals
  const [archiveConfirmCenter, setArchiveConfirmCenter] = useState<Center | null>(null);
  const [permDeleteCenter, setPermDeleteCenter] = useState<Center | null>(null);
  const [busyConfirm, setBusyConfirm] = useState(false);
  const [exportingCenterId, setExportingCenterId] = useState<string | null>(null);
  const [regeneratingCenterId, setRegeneratingCenterId] = useState<string | null>(null);
  const [togglingCenterId, setTogglingCenterId] = useState<string | null>(null);
  const [restoringCenterId, setRestoringCenterId] = useState<string | null>(null);
  const [deletingInviteCode, setDeletingInviteCode] = useState<string | null>(null);

  // Search, filters & pagination
  const [centerSearch, setCenterSearch] = useState('');
  const [centerFilter, setCenterFilter] = useState<
    'all' | 'active' | 'pending' | 'dedicated' | 'shared' | 'inactive'
  >('all');
  const [centersPage, setCentersPage] = useState(1);
  const [archiveSearch, setArchiveSearch] = useState('');
  const [archivePage, setArchivePage] = useState(1);
  const [auditSearch, setAuditSearch] = useState('');
  const [auditPage, setAuditPage] = useState(1);
  const [dedicatedCenterStats, setDedicatedCenterStats] = useState<
    Record<string, { students: number; teachers: number; groups: number }>
  >({});

  // Optional MFA enrollment modal from Super Admin header
  const [showMfaModal, setShowMfaModal] = useState(false);
  const [mfaEnrolled, setMfaEnrolled] = useState<boolean>(() => {
    const user = auth.currentUser;
    return user ? multiFactor(user).enrolledFactors.length > 0 : Boolean(currentUser.mfaEnabled);
  });

  const [seeding, setSeeding] = useState(false);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    let isMounted = true;
    const logErr = (err: unknown, path: string) => {
      if (!isMounted) return;
      console.error(
        'Firestore Error:',
        JSON.stringify(buildFirestoreErrorInfo(err, OperationType.LIST, path))
      );
      setFeedback({ type: 'error', text: noPermissionRef.current });
    };

    const unsubCenters = onSnapshot(
      collection(db, 'centers'),
      (snap) => {
        if (!isMounted) return;
        const list = snap.docs.map((d) => d.data() as Center);
        list.sort((a, b) => a.name.localeCompare(b.name));
        setCenters(list);
        setLoading(false);
      },
      (err) => {
        if (!isMounted) return;
        setLoading(false);
        logErr(err, 'centers');
      }
    );

    const unsubUsers = onSnapshot(
      collection(db, 'users'),
      (snap) => {
        if (!isMounted) return;
        const list = snap.docs
          .map((d) => d.data() as UserAccount)
          .filter((u) => u.role !== 'super_admin');
        setAllUsers(list);
      },
      (err) => logErr(err, 'users')
    );

    const unsubStudents = onSnapshot(
      collection(db, 'students'),
      (snap) => {
        if (!isMounted) return;
        setStudents(snap.docs.map((d) => d.data() as Student));
      },
      () => {}
    );

    const unsubTeachers = onSnapshot(
      collection(db, 'teachers'),
      (snap) => {
        if (!isMounted) return;
        setTeachers(snap.docs.map((d) => d.data() as Teacher));
      },
      () => {}
    );

    const unsubGroups = onSnapshot(
      collection(db, 'groups'),
      (snap) => {
        if (!isMounted) return;
        setGroups(snap.docs.map((d) => d.data() as Group));
      },
      () => {}
    );

    const unsubInvites = onSnapshot(
      query(collection(db, 'auth_invites'), where('used', '==', false)),
      (snap) => {
        if (!isMounted) return;
        setInvites(snap.docs.map((d) => d.data() as AuthInvite));
      },
      (err) => logErr(err, 'auth_invites')
    );

    const unsubAudit = onSnapshot(
      collection(db, 'auditLog'),
      (snap) => {
        if (!isMounted) return;
        const list = snap.docs.map((d) => d.data() as AuditLogEntry);
        list.sort((a, b) => toTimestampMillis(b.createdAt) - toTimestampMillis(a.createdAt));
        setAuditLogs(list.slice(0, 150));
      },
      () => {}
    );

    return () => {
      isMounted = false;
      unsubCenters();
      unsubUsers();
      unsubStudents();
      unsubTeachers();
      unsubGroups();
      unsubInvites();
      unsubAudit();
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (passwordModalUser && !savingUserPassword) {
        setPasswordModalUser(null);
      } else if (usersModalCenter) {
        setUsersModalCenter(null);
      } else if (dbModalCenter && !savingEditDb) {
        setDbModalCenter(null);
      } else if (showCreateCenter && !savingCenter) {
        setShowCreateCenter(false);
      } else if (adminModalCenter && !savingAdmin) {
        setAdminModalCenter(null);
      } else if (showMfaModal) {
        setShowMfaModal(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    showCreateCenter,
    savingCenter,
    adminModalCenter,
    savingAdmin,
    showMfaModal,
    dbModalCenter,
    savingEditDb,
    usersModalCenter,
    passwordModalUser,
    savingUserPassword,
  ]);

  const admins = useMemo(
    () => allUsers.filter((u) => u.role === 'admin'),
    [allUsers]
  );

  const activeCenters = useMemo(
    () => centers.filter((c) => c.archived !== true),
    [centers]
  );

  const archivedCenters = useMemo(
    () => centers.filter((c) => c.archived === true),
    [centers]
  );

  useEffect(() => {
    let cancelled = false;
    const sameProjectDedicated = activeCenters.filter(
      (c) =>
        c.storageMode === 'dedicated' &&
        c.dedicatedConfig?.projectId?.trim() === FIREBASE_PROJECT_ID
    );
    if (sameProjectDedicated.length === 0) {
      setDedicatedCenterStats({});
      return;
    }

    (async () => {
      const nextStats: Record<string, { students: number; teachers: number; groups: number }> = {};
      await Promise.all(
        sameProjectDedicated.map(async (c) => {
          try {
            const targetDb = getCenterDb(c);
            const [stSnap, trSnap, grSnap] = await Promise.all([
              getDocs(query(collection(targetDb, 'students'), where('centerId', '==', c.id))),
              getDocs(query(collection(targetDb, 'teachers'), where('centerId', '==', c.id))),
              getDocs(query(collection(targetDb, 'groups'), where('centerId', '==', c.id))),
            ]);
            nextStats[c.id] = {
              students: stSnap.docs.filter((d) => (d.data() as Student).archived !== true).length,
              teachers: trSnap.docs.filter((d) => (d.data() as Teacher).archived !== true).length,
              groups: grSnap.docs.filter((d) => (d.data() as Group).archived !== true).length,
            };
          } catch {
            // Keep fallback counts from allUsers when dedicated DB is unreadable from client
          }
        })
      );
      if (!cancelled) {
        setDedicatedCenterStats(nextStats);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [activeCenters]);

  const filteredCenters = useMemo(() => {
    const q = centerSearch.trim().toLowerCase();
    return activeCenters.filter((c) => {
      if (centerFilter === 'pending' && (c.activationStatus ?? 'active') !== 'pending') return false;
      if (centerFilter === 'active' && (!c.isActive || (c.activationStatus ?? 'active') !== 'active')) {
        return false;
      }
      if (centerFilter === 'dedicated' && c.storageMode !== 'dedicated') return false;
      if (centerFilter === 'shared' && c.storageMode === 'dedicated') return false;
      if (centerFilter === 'inactive' && c.isActive) return false;

      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.id.toLowerCase().includes(q) ||
        (c.adminEmail || '').toLowerCase().includes(q)
      );
    });
  }, [activeCenters, centerSearch, centerFilter]);

  const CENTERS_PER_PAGE = 12;
  const totalCentersPages = Math.max(1, Math.ceil(filteredCenters.length / CENTERS_PER_PAGE));
  const safeCentersPage = Math.min(centersPage, totalCentersPages);
  const paginatedCenters = useMemo(
    () =>
      filteredCenters.slice(
        (safeCentersPage - 1) * CENTERS_PER_PAGE,
        safeCentersPage * CENTERS_PER_PAGE
      ),
    [filteredCenters, safeCentersPage]
  );

  const filteredArchivedCenters = useMemo(() => {
    const q = archiveSearch.trim().toLowerCase();
    if (!q) return archivedCenters;
    return archivedCenters.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.id.toLowerCase().includes(q) ||
        (c.adminEmail || '').toLowerCase().includes(q)
    );
  }, [archivedCenters, archiveSearch]);

  const ARCHIVE_PER_PAGE = 12;
  const totalArchivePages = Math.max(1, Math.ceil(filteredArchivedCenters.length / ARCHIVE_PER_PAGE));
  const safeArchivePage = Math.min(archivePage, totalArchivePages);
  const paginatedArchivedCenters = useMemo(
    () =>
      filteredArchivedCenters.slice(
        (safeArchivePage - 1) * ARCHIVE_PER_PAGE,
        safeArchivePage * ARCHIVE_PER_PAGE
      ),
    [filteredArchivedCenters, safeArchivePage]
  );

  const filteredAuditLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    if (!q) return auditLogs;
    return auditLogs.filter(
      (log) =>
        log.actorName.toLowerCase().includes(q) ||
        log.action.toLowerCase().includes(q) ||
        log.entityName.toLowerCase().includes(q) ||
        log.centerId.toLowerCase().includes(q) ||
        (log.details || '').toLowerCase().includes(q)
    );
  }, [auditLogs, auditSearch]);

  const AUDIT_PER_PAGE = 20;
  const totalAuditPages = Math.max(1, Math.ceil(filteredAuditLogs.length / AUDIT_PER_PAGE));
  const safeAuditPage = Math.min(auditPage, totalAuditPages);
  const paginatedAuditLogs = useMemo(
    () =>
      filteredAuditLogs.slice(
        (safeAuditPage - 1) * AUDIT_PER_PAGE,
        safeAuditPage * AUDIT_PER_PAGE
      ),
    [filteredAuditLogs, safeAuditPage]
  );

  const centerUsersFiltered = useMemo(() => {
    if (!usersModalCenter) return [];
    const q = usersModalSearch.trim().toLowerCase();
    return allUsers
      .filter((u) => u.centerId === usersModalCenter.id)
      .filter((u) => {
        if (!q) return true;
        return (
          u.fullName.toLowerCase().includes(q) ||
          u.email.toLowerCase().includes(q) ||
          u.role.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.role.localeCompare(b.role) || a.fullName.localeCompare(b.fullName));
  }, [allUsers, usersModalCenter, usersModalSearch]);

  const openCreateCenterWizard = () => {
    setCenterModalError(null);
    setWizardStep(1);
    setCenterName('');
    setCoursesInput(DEFAULT_COURSES.join(', '));
    setLogoUrl('');
    setNewAdminFullName('');
    setNewAdminEmail('');
    setNewAdminPhone('');
    setNewAdminPassword(generateStrongPassword(12));
    setShowNewAdminPass(false);
    setNewAdminMustChangePass(true);
    setWizardStorageMode('shared');
    setDedProjectId('');
    setDedApiKey('');
    setDedDatabaseId('(default)');
    setDedAuthDomain('');
    setDedAppId('');
    setDedServiceAccountJson('');
    setDedTestResult(null);
    setShowCreateCenter(true);
  };

  const handleLogoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCenterModalError(null);
    try {
      const dataUrl = await compressLogoFileToDataUrl(file);
      setLogoUrl(dataUrl);
    } catch {
      setCenterModalError(t.errors.unexpected);
    }
  };

  const validateWizardStep1 = (): boolean => {
    setCenterModalError(null);
    const trimmedName = centerName.trim().slice(0, BLUEPRINT_LIMITS.NAME_MAX);
    const adminName = newAdminFullName.trim().slice(0, BLUEPRINT_LIMITS.NAME_MAX);
    const adminMail = normalizeAuthIdentifier(newAdminEmail).slice(0, BLUEPRINT_LIMITS.EMAIL_MAX);
    const courses = coursesInput
      .split(',')
      .map((c) => c.trim())
      .filter((c) => c.length > 0)
      .slice(0, BLUEPRINT_LIMITS.COURSES_MAX);

    if (trimmedName.length < 2) {
      setCenterModalError(t.auth.invalidCenterName);
      return false;
    }
    if (courses.length === 0) {
      setCenterModalError(t.auth.selectCourseRequired);
      return false;
    }
    if (adminName.length < 2) {
      setCenterModalError(t.auth.invalidFullName);
      return false;
    }
    if (!adminMail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminMail)) {
      setCenterModalError(t.auth.invalidEmailFormat);
      return false;
    }
    if (newAdminPassword.trim().length < 8) {
      setCenterModalError(t.forcePassword.errMinLength);
      return false;
    }
    return true;
  };

  const handleWizardNextStep = () => {
    if (!validateWizardStep1()) return;
    setWizardStep(2);
  };

  const handleTestWizardDedicatedDb = async () => {
    setCenterModalError(null);
    setDedTestResult(null);
    if (!dedProjectId.trim() || !dedApiKey.trim()) {
      setCenterModalError('Укажите Project ID и Web API Key для проверки подключения.');
      return;
    }
    setTestingDedDb(true);
    try {
      const res = await testDedicatedDbConnection({
        projectId: dedProjectId.trim(),
        apiKey: dedApiKey.trim(),
        firestoreDatabaseId: dedDatabaseId.trim() || '(default)',
        authDomain: dedAuthDomain.trim() || undefined,
        appId: dedAppId.trim() || undefined,
        serviceAccountJson: dedServiceAccountJson.trim() || undefined,
      });
      setDedTestResult({
        ok: true,
        message: `Подключение подтверждено (запись и чтение успешны, ${res.latencyMs} мс, БД: ${res.databaseId}).`,
      });
    } catch (err) {
      const msg = formatFirebaseErrorMessage(err);
      setDedTestResult({ ok: false, message: msg });
      setCenterModalError(msg);
    } finally {
      setTestingDedDb(false);
    }
  };

  const handleCreateCenterAndAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateWizardStep1()) {
      setWizardStep(1);
      return;
    }

    const trimmedName = centerName.trim().slice(0, BLUEPRINT_LIMITS.NAME_MAX);
    const adminName = newAdminFullName.trim().slice(0, BLUEPRINT_LIMITS.NAME_MAX);
    const adminTel = newAdminPhone.trim().slice(0, BLUEPRINT_LIMITS.PHONE_MAX);
    const courses = coursesInput
      .split(',')
      .map((c) => c.trim())
      .filter((c) => c.length > 0)
      .slice(0, BLUEPRINT_LIMITS.COURSES_MAX);

    if (wizardStorageMode === 'dedicated' && (!dedProjectId.trim() || !dedApiKey.trim())) {
      setCenterModalError('Заполните Project ID и API Key для отдельной базы данных.');
      return;
    }

    setSavingCenter(true);
    setCenterModalError(null);
    try {
      const res = await createCenterAndAdminDirect({
        actor: currentUser,
        centerName: trimmedName,
        courses,
        ...(logoUrl ? { logoUrl } : {}),
        adminFullName: adminName,
        adminLoginOrEmail: newAdminEmail,
        adminPhone: adminTel,
        adminPassword: newAdminPassword.trim(),
        mustChangePassword: newAdminMustChangePass,
        storageMode: wizardStorageMode,
        dedicatedConfig:
          wizardStorageMode === 'dedicated'
            ? {
                projectId: dedProjectId.trim(),
                apiKey: dedApiKey.trim(),
                firestoreDatabaseId: dedDatabaseId.trim() || '(default)',
                authDomain: dedAuthDomain.trim() || undefined,
                appId: dedAppId.trim() || undefined,
                serviceAccountJson: dedServiceAccountJson.trim() || undefined,
              }
            : null,
      });

      setShowCreateCenter(false);
      setTempPwdModal({
        fullName: `${trimmedName} — ${adminName}`,
        email: res.email,
        tempPassword: res.adminPassword,
        activationCode: res.activationCode,
        activationExpiresAtLabel: new Date(res.activationExpiresAtIso).toLocaleDateString(),
      });
    } catch (err) {
      setCenterModalError(formatFirebaseErrorMessage(err));
    } finally {
      setSavingCenter(false);
    }
  };

  const handleRegenerateActivationCode = async (center: Center) => {
    setRegeneratingCenterId(center.id);
    setFeedback(null);
    try {
      const res = await regenerateCenterActivationCode(center.id);
      setTempPwdModal({
        fullName: center.name,
        activationCode: res.activationCode,
        activationExpiresAtLabel: new Date(res.activationExpiresAtIso).toLocaleDateString(),
      });
    } catch (err) {
      setFeedback({ type: 'error', text: formatFirebaseErrorMessage(err) });
    } finally {
      setRegeneratingCenterId(null);
    }
  };

  const openDedicatedDbModal = (center: Center) => {
    setEditDbError(null);
    setEditDedTestResult(null);
    setEditDedProjectId(center.dedicatedConfig?.projectId || '');
    setEditDedApiKey(center.dedicatedConfig?.apiKey || '');
    setEditDedDatabaseId(center.dedicatedConfig?.firestoreDatabaseId || '(default)');
    setEditDedAuthDomain(center.dedicatedConfig?.authDomain || '');
    setEditDedAppId(center.dedicatedConfig?.appId || '');
    setEditDedServiceAccountJson('');
    setDbModalCenter(center);
  };

  const handleTestEditDedicatedDb = async () => {
    setEditDbError(null);
    setEditDedTestResult(null);
    if (!editDedProjectId.trim() || !editDedApiKey.trim()) {
      setEditDbError('Укажите Project ID и Web API Key.');
      return;
    }
    setEditTestingDedDb(true);
    try {
      const res = await testDedicatedDbConnection({
        projectId: editDedProjectId.trim(),
        apiKey: editDedApiKey.trim(),
        firestoreDatabaseId: editDedDatabaseId.trim() || '(default)',
        authDomain: editDedAuthDomain.trim() || undefined,
        appId: editDedAppId.trim() || undefined,
        serviceAccountJson: editDedServiceAccountJson.trim() || undefined,
      });
      setEditDedTestResult({
        ok: true,
        message: `Подключение подтверждено (${res.latencyMs} мс, БД: ${res.databaseId}).`,
      });
    } catch (err) {
      const msg = formatFirebaseErrorMessage(err);
      setEditDedTestResult({ ok: false, message: msg });
      setEditDbError(msg);
    } finally {
      setEditTestingDedDb(false);
    }
  };

  const handleSaveCenterDedicatedDb = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dbModalCenter) return;
    setEditDbError(null);
    if (!editDedProjectId.trim() || !editDedApiKey.trim()) {
      setEditDbError('Заполните Project ID и API Key.');
      return;
    }
    setSavingEditDb(true);
    try {
      const res = await connectCenterDedicatedDb(dbModalCenter.id, {
        projectId: editDedProjectId.trim(),
        apiKey: editDedApiKey.trim(),
        firestoreDatabaseId: editDedDatabaseId.trim() || '(default)',
        authDomain: editDedAuthDomain.trim() || undefined,
        appId: editDedAppId.trim() || undefined,
        serviceAccountJson: editDedServiceAccountJson.trim() || undefined,
      });
      setFeedback({
        type: 'success',
        text: `Отдельная БД подключена к центру «${dbModalCenter.name}» (${res.latencyMs} мс).`,
      });
      setDbModalCenter(null);
    } catch (err) {
      setEditDbError(formatFirebaseErrorMessage(err));
    } finally {
      setSavingEditDb(false);
    }
  };

  const openChangePasswordModal = (user: UserAccount) => {
    setPasswordModalError(null);
    setNewUserPassword(generateStrongPassword(12));
    setShowUserPassInput(true);
    setMustChangeOnNextLogin(true);
    setPasswordModalUser(user);
  };

  const handleSuperAdminChangeUserPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordModalUser) return;
    setPasswordModalError(null);

    const trimmedPwd = newUserPassword.trim();
    if (trimmedPwd.length < 8) {
      setPasswordModalError(t.forcePassword.errMinLength);
      return;
    }

    setSavingUserPassword(true);
    try {
      const res = await changeUserPasswordBySuperAdmin({
        targetUid: passwordModalUser.uid,
        newPassword: trimmedPwd,
        mustChangePassword: mustChangeOnNextLogin,
      });

      const targetEmail = res.email || passwordModalUser.email;
      const targetName = res.fullName || passwordModalUser.fullName;
      setPasswordModalUser(null);
      setTempPwdModal({
        fullName: targetName,
        email: targetEmail,
        tempPassword: trimmedPwd,
      });
    } catch (err) {
      setPasswordModalError(formatFirebaseErrorMessage(err));
    } finally {
      setSavingUserPassword(false);
    }
  };

  const handleToggleCenterActive = async (center: Center) => {
    if (togglingCenterId === center.id) return;
    setTogglingCenterId(center.id);
    setFeedback(null);
    const nextActive = !center.isActive;
    try {
      await updateDoc(doc(db, 'centers', center.id), {
        isActive: nextActive,
        updatedAt: serverTimestamp(),
      });
      await logAuditEvent({
        actor: currentUser,
        centerId: center.id,
        action: 'toggle_center',
        entityType: 'center',
        entityId: center.id,
        entityName: center.name,
        details: nextActive ? 'active' : 'inactive',
      });
    } catch (err) {
      console.error(
        'Firestore Error:',
        JSON.stringify(buildFirestoreErrorInfo(err, OperationType.UPDATE, `centers/${center.id}`))
      );
      setFeedback({ type: 'error', text: t.errors.noPermission });
    } finally {
      setTogglingCenterId(null);
    }
  };

  const handleSoftDeleteCenter = async () => {
    if (!archiveConfirmCenter) return;
    setBusyConfirm(true);
    setFeedback(null);
    try {
      await updateDoc(doc(db, 'centers', archiveConfirmCenter.id), {
        archived: true,
        isActive: false,
        deletedAt: serverTimestamp(),
        deletedBy: currentUser.uid,
        updatedAt: serverTimestamp(),
      });
      await logAuditEvent({
        actor: currentUser,
        centerId: archiveConfirmCenter.id,
        action: 'archive',
        entityType: 'center',
        entityId: archiveConfirmCenter.id,
        entityName: archiveConfirmCenter.name,
      });
      setFeedback({ type: 'success', text: t.superAdmin.archivedCenterMsg });
      setArchiveConfirmCenter(null);
    } catch (err) {
      console.error(
        'Firestore Error:',
        JSON.stringify(
          buildFirestoreErrorInfo(err, OperationType.UPDATE, `centers/${archiveConfirmCenter.id}`)
        )
      );
      throw new Error(t.errors.noPermission);
    } finally {
      setBusyConfirm(false);
    }
  };

  const handleRestoreCenter = async (center: Center) => {
    if (restoringCenterId === center.id) return;
    setRestoringCenterId(center.id);
    setFeedback(null);
    try {
      await updateDoc(doc(db, 'centers', center.id), {
        archived: false,
        isActive: true,
        deletedAt: null,
        deletedBy: '',
        updatedAt: serverTimestamp(),
      });
      await logAuditEvent({
        actor: currentUser,
        centerId: center.id,
        action: 'restore',
        entityType: 'center',
        entityId: center.id,
        entityName: center.name,
      });
      setFeedback({ type: 'success', text: t.superAdmin.restoredCenterMsg });
    } catch (err) {
      console.error(
        'Firestore Error:',
        JSON.stringify(buildFirestoreErrorInfo(err, OperationType.UPDATE, `centers/${center.id}`))
      );
      setFeedback({ type: 'error', text: t.errors.noPermission });
    } finally {
      setRestoringCenterId(null);
    }
  };

  const handleExportCenterArchive = async (center: Center) => {
    setExportingCenterId(center.id);
    setFeedback(null);
    try {
      const targetDb = getCenterDb(center);
      const [stSnap, attSnap, grSnap, subSnap] = await Promise.all([
        getDocs(query(collection(targetDb, 'students'), where('centerId', '==', center.id))),
        getDocs(query(collection(targetDb, 'attendance'), where('centerId', '==', center.id))),
        getDocs(query(collection(targetDb, 'grades'), where('centerId', '==', center.id))),
        getDocs(query(collection(targetDb, 'test_submissions'), where('centerId', '==', center.id))),
      ]);
      await exportCenterFullArchiveToExcel({
        centerName: center.name,
        students: stSnap.docs.map((d) => d.data() as Student),
        attendanceRecords: attSnap.docs.map((d) => d.data() as AttendanceRecord),
        gradeRecords: grSnap.docs.map((d) => d.data() as GradeRecord),
        submissions: subSnap.docs.map((d) => d.data() as TestSubmission),
      });
    } catch (err) {
      console.error('Center export error:', err);
      setFeedback({ type: 'error', text: t.errors.unexpected });
    } finally {
      setExportingCenterId(null);
    }
  };

  const deleteCenterCollectionDocs = async (
    targetDb: Firestore,
    collectionName: string,
    centerId: string
  ) => {
    const snap = await getDocs(
      query(collection(targetDb, collectionName), where('centerId', '==', centerId))
    );
    if (snap.empty) return;
    for (let i = 0; i < snap.docs.length; i += 400) {
      const batch = writeBatch(targetDb);
      snap.docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
  };

  const handlePermanentDeleteCenter = async () => {
    if (!permDeleteCenter) return;
    const centerToDelete = permDeleteCenter;
    setBusyConfirm(true);
    setFeedback(null);
    try {
      const centerCollections = [
        'students',
        'teachers',
        'groups',
        'attendance',
        'grades',
        'tests',
        'test_answer_keys',
        'test_submissions',
      ];
      const sharedControlCollections = ['users', 'auth_invites', 'center_notifications'];

      for (const coll of [...sharedControlCollections, ...centerCollections]) {
        await deleteCenterCollectionDocs(db, coll, centerToDelete.id).catch(() => {});
      }
      await deleteDoc(doc(db, 'center_secrets', centerToDelete.id)).catch(() => {});

      if (
        centerToDelete.storageMode === 'dedicated' &&
        centerToDelete.dedicatedConfig?.projectId?.trim() === FIREBASE_PROJECT_ID
      ) {
        const targetDb = getCenterDb(centerToDelete);
        if (targetDb !== db) {
          for (const coll of centerCollections) {
            await deleteCenterCollectionDocs(targetDb, coll, centerToDelete.id).catch(() => {});
          }
        }
      }

      await deleteDoc(doc(db, 'centers', centerToDelete.id));
      await logAuditEvent({
        actor: currentUser,
        centerId: centerToDelete.id,
        action: 'delete',
        entityType: 'center',
        entityId: centerToDelete.id,
        entityName: centerToDelete.name,
      });
      setFeedback({ type: 'success', text: t.superAdmin.permanentDeletedCenterMsg });
      setPermDeleteCenter(null);
    } catch (err) {
      console.error(
        'Firestore Error:',
        JSON.stringify(
          buildFirestoreErrorInfo(err, OperationType.DELETE, `centers/${centerToDelete.id}`)
        )
      );
      throw new Error(t.errors.noPermission);
    } finally {
      setBusyConfirm(false);
    }
  };

  const handleAssignAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminModalCenter) return;
    setAdminModalError(null);

    const fullName = adminFullName.trim().slice(0, BLUEPRINT_LIMITS.NAME_MAX);
    const email = normalizeAuthIdentifier(adminEmail).slice(0, BLUEPRINT_LIMITS.EMAIL_MAX);
    const phone = adminPhone.trim().slice(0, BLUEPRINT_LIMITS.PHONE_MAX);
    const manualUid = adminUidInput.trim();

    if (fullName.length < 2) {
      setAdminModalError(t.auth.invalidFullName);
      return;
    }
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setAdminModalError(t.auth.invalidEmailFormat);
      return;
    }

    if (manualUid && !/^[a-zA-Z0-9_-]{4,128}$/.test(manualUid)) {
      setAdminModalError(t.auth.invalidUidFormat);
      return;
    }

    if (!manualUid && adminPasswordInput.trim() && adminPasswordInput.trim().length < 8) {
      setAdminModalError(t.forcePassword.errMinLength);
      return;
    }

    setSavingAdmin(true);
    try {
      const res = await assignCenterAdminDirect({
        actor: currentUser,
        center: adminModalCenter,
        fullName,
        loginOrEmail: email,
        phone,
        ...(manualUid ? { manualUid } : {}),
        ...(!manualUid && adminPasswordInput.trim() ? { password: adminPasswordInput.trim() } : {}),
      });

      setAdminModalCenter(null);
      setAdminFullName('');
      setAdminEmail('');
      setAdminPhone('');
      setAdminPasswordInput('');
      setAdminUidInput('');

      if (res.mode === 'created' && res.tempPassword) {
        setTempPwdModal({
          fullName: res.fullName || fullName,
          email: res.email || email,
          tempPassword: res.tempPassword,
        });
      } else {
        setFeedback({ type: 'success', text: `${res.fullName || fullName} (${res.email || email})` });
      }
    } catch (err) {
      setAdminModalError(formatFirebaseErrorMessage(err));
    } finally {
      setSavingAdmin(false);
    }
  };

  const handleDeleteInvite = async (inviteCode: string) => {
    if (deletingInviteCode === inviteCode) return;
    setDeletingInviteCode(inviteCode);
    setFeedback(null);
    try {
      await deleteDoc(doc(db, 'auth_invites', inviteCode));
    } catch (err) {
      console.error(
        'Firestore Error:',
        JSON.stringify(
          buildFirestoreErrorInfo(err, OperationType.DELETE, `auth_invites/${inviteCode}`)
        )
      );
      setFeedback({ type: 'error', text: t.errors.noPermission });
    } finally {
      setDeletingInviteCode(null);
    }
  };

  const handleSeedDemo = async () => {
    setSeeding(true);
    setFeedback(null);
    try {
      const res = await seedCambridgeDemoData(currentUser.uid);
      setFeedback({
        type: 'success',
        text: res.emailPasswordDisabled
          ? t.auth.emailDisabledError
          : `Cambridge Academy (${res.createdAuthUsers}, ${DEMO_DEFAULT_PASSWORD})`,
      });
    } catch (err) {
      console.error('Seed demo error:', err);
      setFeedback({ type: 'error', text: t.errors.unexpected });
    } finally {
      setSeeding(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-8 py-6 sm:py-8 space-y-6">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2.5 text-xs font-medium text-[#0943FF] dark:text-[#60A5FA]">
            <HamkorLogo variant="auto" className="h-5" alt={t.brand.name} />
            <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">|</span>
            <Shield className="w-3.5 h-3.5" />
            <span>{t.superAdmin.systemBadge}</span>
          </div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
            {t.superAdmin.title}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {mfaEnrolled ? (
            <span className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 text-xs font-semibold">
              <ShieldCheck className="w-4 h-4" />
              <span>{t.superAdmin.mfaStatusActive}</span>
            </span>
          ) : (
            <button
              type="button"
              onClick={() => setShowMfaModal(true)}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 text-xs font-semibold"
            >
              <Shield className="w-4 h-4" />
              <span>{t.superAdmin.mfaSetupBtn}</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleSeedDemo}
            disabled={seeding}
            className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F172A] hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-medium transition-colors whitespace-nowrap"
          >
            <Database className="w-4 h-4 text-[#0943FF] dark:text-[#60A5FA]" />
            <span>{seeding ? t.superAdmin.seeding : t.superAdmin.seedDemoBtn}</span>
          </button>

          <button
            type="button"
            onClick={openCreateCenterWizard}
            className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#0943FF] hover:bg-[#0132AB] text-white text-xs font-semibold transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>{t.superAdmin.addCenterBtn}</span>
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-slate-200/70 dark:bg-slate-800/70">
        <button
          type="button"
          onClick={() => setActiveTab('centers')}
          className={`min-h-[38px] inline-flex items-center gap-2 px-4 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
            activeTab === 'centers'
              ? 'bg-white dark:bg-[#0F172A] text-slate-900 dark:text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-300'
          }`}
        >
          <Building2 className="w-3.5 h-3.5" />
          <span>{t.superAdmin.tabCenters} ({activeCenters.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('super_ai')}
          className={`min-h-[38px] inline-flex items-center gap-2 px-4 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
            activeTab === 'super_ai'
              ? 'bg-[#0943FF] text-white shadow-sm'
              : 'text-[#0132AB] dark:text-[#60A5FA] hover:bg-white/60 dark:hover:bg-slate-800'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>{t.superAdmin.tabSuperAi}</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('archive')}
          className={`min-h-[38px] inline-flex items-center gap-2 px-4 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
            activeTab === 'archive'
              ? 'bg-white dark:bg-[#0F172A] text-slate-900 dark:text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-300'
          }`}
        >
          <Archive className="w-3.5 h-3.5" />
          <span>{t.superAdmin.tabArchive} ({archivedCenters.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('audit')}
          className={`min-h-[38px] inline-flex items-center gap-2 px-4 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
            activeTab === 'audit'
              ? 'bg-white dark:bg-[#0F172A] text-slate-900 dark:text-white shadow-sm'
              : 'text-slate-600 dark:text-slate-300'
          }`}
        >
          <History className="w-3.5 h-3.5" />
          <span>{t.superAdmin.tabAudit}</span>
        </button>
      </div>

      {feedback && (
        <div
          className={`p-4 rounded-xl border text-sm flex items-start justify-between gap-3 ${
            feedback.type === 'success'
              ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200'
              : 'border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-900 dark:text-red-200'
          }`}
        >
          <div className="flex items-start gap-3">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-5 h-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <AlertCircle className="w-5 h-5 shrink-0 text-red-600 dark:text-red-400" />
            )}
            <span className="leading-relaxed">{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label={t.common.dismiss}
            className="shrink-0 p-1 rounded-lg opacity-70 hover:opacity-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* TAB: ACTIVE CENTERS */}
      {activeTab === 'centers' && (
        <>
          {loading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="h-52 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] animate-pulse"
                />
              ))}
            </div>
          ) : activeCenters.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-10 text-center space-y-4">
              <div className="w-12 h-12 rounded-xl bg-[#EEF4FF] dark:bg-slate-800 text-[#0943FF] dark:text-[#60A5FA] flex items-center justify-center mx-auto">
                <Building2 className="w-6 h-6" />
              </div>
              <h2 className="text-lg font-semibold text-slate-900 dark:text-white">
                {t.superAdmin.noCenters}
              </h2>
              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={handleSeedDemo}
                  disabled={seeding}
                  className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#0943FF] hover:bg-[#0132AB] text-white text-sm font-semibold transition-colors"
                >
                  <Database className="w-4 h-4" />
                  <span>{t.superAdmin.seedDemoBtn}</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Search & Status Filter Bar */}
              <div className="flex flex-col sm:flex-row gap-3">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={centerSearch}
                    onChange={(e) => {
                      setCenterSearch(e.target.value);
                      setCentersPage(1);
                    }}
                    placeholder={t.superAdmin.searchCentersPlaceholder}
                    className="w-full min-h-[42px] pl-10 pr-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F172A] text-sm text-slate-900 dark:text-slate-100"
                  />
                </div>
                <select
                  value={centerFilter}
                  onChange={(e) => {
                    setCenterFilter(
                      e.target.value as
                        | 'all'
                        | 'active'
                        | 'pending'
                        | 'dedicated'
                        | 'shared'
                        | 'inactive'
                    );
                    setCentersPage(1);
                  }}
                  aria-label={t.common.filter}
                  className="min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F172A] text-sm text-slate-900 dark:text-slate-100"
                >
                  <option value="all">{t.common.all} ({activeCenters.length})</option>
                  <option value="active">{t.superAdmin.activationActiveBadge}</option>
                  <option value="pending">{t.superAdmin.filterPendingActivation}</option>
                  <option value="dedicated">{t.superAdmin.filterDedicatedDb}</option>
                  <option value="shared">{t.superAdmin.filterSharedDb}</option>
                  <option value="inactive">{t.common.inactive}</option>
                </select>
              </div>

              {paginatedCenters.length === 0 ? (
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                  {t.common.noData}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                  {paginatedCenters.map((center) => {
                    const centerAdmins = admins.filter((a) => a.centerId === center.id);
                    const centerUsers = allUsers.filter((u) => u.centerId === center.id);
                    const centerUserCount = centerUsers.length;
                    const isDedicatedDb = center.storageMode === 'dedicated';
                    const dedStats = dedicatedCenterStats[center.id];
                    const cStudents = isDedicatedDb
                      ? (dedStats?.students ?? centerUsers.filter((u) => u.role === 'student' && u.isActive).length)
                      : students.filter((s) => s.centerId === center.id && s.archived !== true).length;
                    const cTeachers = isDedicatedDb
                      ? (dedStats?.teachers ?? centerUsers.filter((u) => u.role === 'teacher' && u.isActive).length)
                      : teachers.filter((tr) => tr.centerId === center.id && tr.archived !== true).length;
                    const cGroups = isDedicatedDb
                      ? (dedStats?.groups ?? 0)
                      : groups.filter((g) => g.centerId === center.id && g.archived !== true).length;
                    const isPendingActivation = (center.activationStatus ?? 'active') === 'pending';

                    return (
                      <div
                        key={center.id}
                        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] p-6 flex flex-col justify-between gap-5"
                      >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          {center.logoUrl && (
                            <img
                              src={center.logoUrl}
                              alt={center.name}
                              className="w-10 h-10 rounded-xl object-contain border border-slate-200 dark:border-slate-700 bg-white shrink-0"
                            />
                          )}
                          <div className="space-y-0.5 min-w-0">
                            <h2 className="text-lg font-bold text-slate-900 dark:text-white truncate">
                              {center.name}
                            </h2>
                            <p className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular truncate">
                              ID: {center.id}
                            </p>
                          </div>
                        </div>
                        <span
                          className={`text-xs font-semibold shrink-0 ${
                            center.isActive
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {center.isActive ? t.common.active : t.common.inactive}
                        </span>
                      </div>

                      {/* Activation Status & DB Storage Mode Badges */}
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg text-[11px] font-semibold border ${
                            isPendingActivation
                              ? 'border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
                              : 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
                          }`}
                        >
                          {isPendingActivation ? (
                            <KeyRound className="w-3 h-3" />
                          ) : (
                            <CheckCircle2 className="w-3 h-3" />
                          )}
                          <span>
                            {isPendingActivation
                              ? t.superAdmin.activationPendingBadge
                              : t.superAdmin.activationActiveBadge}
                          </span>
                        </span>

                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg text-[11px] font-semibold border ${
                            isDedicatedDb
                              ? 'border-violet-200 dark:border-violet-800 bg-violet-50 dark:bg-violet-950/40 text-violet-800 dark:text-violet-300'
                              : 'border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          <HardDrive className="w-3 h-3" />
                          <span>
                            {isDedicatedDb
                              ? t.superAdmin.dedicatedDbBadge
                              : t.superAdmin.sharedDbBadge}
                          </span>
                        </span>
                      </div>

                      <div className="grid grid-cols-3 gap-2 text-center py-2 px-3 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-100 dark:border-slate-800">
                        <div>
                          <div className="text-sm font-bold font-mono-tabular text-slate-900 dark:text-white">
                            {cStudents}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {t.superAdmin.studentsCount}
                          </div>
                        </div>
                        <div>
                          <div className="text-sm font-bold font-mono-tabular text-slate-900 dark:text-white">
                            {cTeachers}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {t.superAdmin.teachersCount}
                          </div>
                        </div>
                        <div>
                          <div className="text-sm font-bold font-mono-tabular text-slate-900 dark:text-white">
                            {cGroups}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {t.superAdmin.groupsCount}
                          </div>
                        </div>
                      </div>

                      <div className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                        <span className="font-medium text-slate-800 dark:text-slate-200">
                          {t.superAdmin.coursesLabel}{' '}
                        </span>
                        {center.courses.join(' · ')}
                      </div>

                      <div className="pt-2 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400 space-y-1.5">
                        <div className="font-medium text-slate-700 dark:text-slate-300">
                          {t.superAdmin.adminsLabel} ({centerAdmins.length}):
                        </div>
                        {centerAdmins.length === 0 ? (
                          <div className="text-slate-400">{t.superAdmin.noAdminAssigned}</div>
                        ) : (
                          centerAdmins.map((adm) => (
                            <div key={adm.uid} className="flex items-center justify-between gap-2">
                              <span className="truncate">
                                {adm.fullName} · {adm.email}
                              </span>
                              {!adm.uid.startsWith('demo_') && !adm.uid.startsWith('pending_') && (
                                <button
                                  type="button"
                                  onClick={() => openChangePasswordModal(adm)}
                                  title={t.superAdmin.changePasswordBtn}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium text-[#0943FF] dark:text-[#60A5FA] shrink-0"
                                >
                                  <Lock className="w-3 h-3" />
                                  <span>{t.superAdmin.changePasswordBtn}</span>
                                </button>
                              )}
                            </div>
                          ))
                        )}

                        {invites
                          .filter((inv) => inv.centerId === center.id && inv.role === 'admin')
                          .map((inv) => (
                            <div
                              key={inv.inviteCode}
                              className="mt-1 flex items-center justify-between gap-2 text-[11px] text-[#0943FF] dark:text-[#60A5FA] font-mono-tabular"
                            >
                              <span className="inline-flex items-center gap-1 truncate">
                                <KeyRound className="w-3 h-3 shrink-0" />
                                <span>{inv.inviteCode} ({inv.targetEmail})</span>
                              </span>
                              <button
                                type="button"
                                disabled={deletingInviteCode === inv.inviteCode}
                                onClick={() => handleDeleteInvite(inv.inviteCode)}
                                className="text-slate-400 hover:text-red-500 shrink-0 disabled:opacity-50"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ))}
                      </div>
                    </div>

                    <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                      <div className="flex flex-wrap items-center gap-2">
                        {isPendingActivation && (
                          <button
                            type="button"
                            disabled={regeneratingCenterId === center.id}
                            onClick={() => handleRegenerateActivationCode(center)}
                            className="flex-1 min-h-[36px] inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 dark:hover:bg-amber-950/70 text-amber-800 dark:text-amber-200 text-xs font-semibold transition-colors whitespace-nowrap disabled:opacity-60"
                          >
                            <RefreshCw className={`w-3.5 h-3.5 ${regeneratingCenterId === center.id ? 'animate-spin' : ''}`} />
                            <span>{t.superAdmin.regenerateCodeBtn}</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            setUsersModalSearch('');
                            setUsersModalCenter(center);
                          }}
                          className="flex-1 min-h-[36px] inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium whitespace-nowrap"
                        >
                          <Users className="w-3.5 h-3.5 text-[#0943FF] dark:text-[#60A5FA]" />
                          <span>
                            {t.superAdmin.manageUsersPasswordsBtn} ({centerUserCount})
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => openDedicatedDbModal(center)}
                          title={isDedicatedDb ? t.superAdmin.dedicatedDbBadge : t.superAdmin.dbConnectBtn}
                          className="min-h-[36px] inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium whitespace-nowrap"
                        >
                          <Database className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                          <span>{isDedicatedDb ? 'БД' : t.superAdmin.dbConnectBtn}</span>
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onEnterCenterAdmin(center)}
                          className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-[#0943FF] hover:bg-[#0132AB] text-white text-xs font-semibold transition-colors whitespace-nowrap"
                        >
                          <span>{t.superAdmin.manageCenter}</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setAdminModalError(null);
                            setAdminPasswordInput(generateStrongPassword(12));
                            setAdminModalCenter(center);
                          }}
                          title={t.superAdmin.assignAdminTitle}
                          className="min-h-[40px] inline-flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-medium"
                        >
                          <UserPlus className="w-3.5 h-3.5" />
                        </button>

                        <button
                          type="button"
                          disabled={togglingCenterId === center.id}
                          onClick={() => handleToggleCenterActive(center)}
                          title={center.isActive ? t.superAdmin.deactivateCenter : t.superAdmin.activateCenter}
                          className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 disabled:opacity-50"
                        >
                          <Power className={`w-4 h-4 ${togglingCenterId === center.id ? 'animate-pulse' : ''}`} />
                        </button>

                        <button
                          type="button"
                          onClick={() => setArchiveConfirmCenter(center)}
                          title={t.superAdmin.softDeleteCenter}
                          className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-red-50 dark:hover:bg-red-950/40 text-slate-500 hover:text-red-600"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
                </div>
              )}

              {totalCentersPages > 1 && (
                <div className="flex items-center justify-between gap-3 pt-2">
                  <span className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                    {t.common.pageOf} {safeCentersPage} {t.common.of} {totalCentersPages} ({t.common.totalLabel} {filteredCenters.length})
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={safeCentersPage <= 1}
                      onClick={() => setCentersPage((p) => Math.max(1, p - 1))}
                      className="min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F172A] text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40"
                    >
                      {t.common.previous}
                    </button>
                    <button
                      type="button"
                      disabled={safeCentersPage >= totalCentersPages}
                      onClick={() => setCentersPage((p) => Math.min(totalCentersPages, p + 1))}
                      className="min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F172A] text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40"
                    >
                      {t.common.next}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* TAB: HAMKOR SUPER AI */}
      {activeTab === 'super_ai' &&
        (FEATURE_FLAGS.superAiEnabled ? (
          <SuperAdminAiView currentUser={currentUser} />
        ) : (
          <UnderDevelopmentView
            sectionTitle={t.superAdmin.tabSuperAi}
            onBack={() => setActiveTab('centers')}
            icon={<Sparkles className="w-8 h-8" />}
          />
        ))}

      {/* TAB: ARCHIVED CENTERS */}
      {activeTab === 'archive' && (
        <div className="space-y-4">
          {archivedCenters.length > 0 && (
            <div className="relative max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={archiveSearch}
                onChange={(e) => {
                  setArchiveSearch(e.target.value);
                  setArchivePage(1);
                }}
                placeholder={t.superAdmin.searchCentersPlaceholder}
                className="w-full min-h-[40px] pl-10 pr-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F172A] text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
          )}

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] overflow-hidden">
            {paginatedArchivedCenters.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
                {archivedCenters.length === 0 ? t.superAdmin.archiveEmpty : t.common.noData}
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {paginatedArchivedCenters.map((center) => {
                  const daysLeft = daysRemainingUntilPurge(center.deletedAt);
                  return (
                    <div
                      key={center.id}
                      className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2.5">
                          <h3 className="text-base font-bold text-slate-900 dark:text-white">
                            {center.name}
                          </h3>
                          <span className="px-2 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-300 text-[11px] font-mono-tabular font-semibold">
                            {daysLeft} {t.common.daysLeft}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                          ID: {center.id} · {center.courses.join(', ')}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={exportingCenterId === center.id}
                          onClick={() => handleExportCenterArchive(center)}
                          className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 disabled:opacity-50"
                        >
                          <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                          <span>{t.superAdmin.exportBeforeDelete}</span>
                        </button>

                        <button
                          type="button"
                          disabled={restoringCenterId === center.id}
                          onClick={() => handleRestoreCenter(center)}
                          className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50"
                        >
                          <ArchiveRestore className="w-3.5 h-3.5" />
                          <span>{t.common.restore}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => setPermDeleteCenter(center)}
                          className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>{t.common.permanentDelete}</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {totalArchivePages > 1 && (
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                {t.common.pageOf} {safeArchivePage} {t.common.of} {totalArchivePages} ({t.common.totalLabel} {filteredArchivedCenters.length})
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safeArchivePage <= 1}
                  onClick={() => setArchivePage((p) => Math.max(1, p - 1))}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F172A] text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40"
                >
                  {t.common.previous}
                </button>
                <button
                  type="button"
                  disabled={safeArchivePage >= totalArchivePages}
                  onClick={() => setArchivePage((p) => Math.min(totalArchivePages, p + 1))}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F172A] text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40"
                >
                  {t.common.next}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB: AUDIT LOG */}
      {activeTab === 'audit' && (
        <div className="space-y-4">
          {auditLogs.length > 0 && (
            <div className="relative max-w-md">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={auditSearch}
                onChange={(e) => {
                  setAuditSearch(e.target.value);
                  setAuditPage(1);
                }}
                placeholder={t.superAdmin.searchAuditPlaceholder}
                className="w-full min-h-[40px] pl-10 pr-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F172A] text-sm text-slate-900 dark:text-slate-100"
              />
            </div>
          )}

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] overflow-hidden">
            {paginatedAuditLogs.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
                {auditLogs.length === 0 ? t.admin.auditLogEmpty : t.common.noData}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900/40">
                      <th className="py-3 px-4 font-medium">{t.admin.auditActor}</th>
                      <th className="py-3 px-4 font-medium">{t.admin.auditAction}</th>
                      <th className="py-3 px-4 font-medium">{t.admin.auditTarget}</th>
                      <th className="py-3 px-4 font-medium">Center ID</th>
                      <th className="py-3 px-4 font-medium text-right">{t.admin.auditWhen}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {paginatedAuditLogs.map((log) => (
                      <tr key={log.id}>
                        <td className="py-3 px-4 font-medium text-slate-900 dark:text-white">
                          {log.actorName}{' '}
                          <span className="text-[11px] text-slate-400">({log.actorRole})</span>
                        </td>
                        <td className="py-3 px-4 font-mono-tabular text-[#0943FF] dark:text-[#60A5FA] font-semibold">
                          {log.action}
                        </td>
                        <td className="py-3 px-4 text-slate-700 dark:text-slate-300">
                          [{log.entityType}] {log.entityName}
                          {log.details ? ` · ${log.details}` : ''}
                        </td>
                        <td className="py-3 px-4 font-mono-tabular text-slate-500">
                          {log.centerId}
                        </td>
                        <td className="py-3 px-4 text-right font-mono-tabular text-slate-500">
                          {formatAuditTime(log.createdAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {totalAuditPages > 1 && (
            <div className="flex items-center justify-between gap-3">
              <span className="text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
                {t.common.pageOf} {safeAuditPage} {t.common.of} {totalAuditPages} ({t.common.totalLabel} {filteredAuditLogs.length})
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safeAuditPage <= 1}
                  onClick={() => setAuditPage((p) => Math.max(1, p - 1))}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F172A] text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40"
                >
                  {t.common.previous}
                </button>
                <button
                  type="button"
                  disabled={safeAuditPage >= totalAuditPages}
                  onClick={() => setAuditPage((p) => Math.min(totalAuditPages, p + 1))}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0F172A] text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40"
                >
                  {t.common.next}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Modal: 2-Step Create Center & Admin Wizard */}
      {showCreateCenter && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-xl rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-6 space-y-5 max-h-[92vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#0943FF] dark:text-[#60A5FA]">
                  Шаг {wizardStep} из 2
                </div>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                  {wizardStep === 1
                    ? t.superAdmin.createCenterModalTitle
                    : t.superAdmin.dbStepTitle}
                </h3>
              </div>
              <button
                type="button"
                disabled={savingCenter}
                onClick={() => setShowCreateCenter(false)}
                aria-label={t.common.close}
                className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateCenterAndAdmin} className="space-y-4">
              {centerModalError && (
                <div className="p-3 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-900 dark:text-red-200 text-xs flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
                  <span>{centerModalError}</span>
                </div>
              )}

              {wizardStep === 1 ? (
                <>
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      {t.superAdmin.centerNameLabel}
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={BLUEPRINT_LIMITS.NAME_MAX}
                      value={centerName}
                      onChange={(e) => setCenterName(e.target.value)}
                      placeholder={t.superAdmin.centerNamePlaceholder}
                      className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      {t.superAdmin.coursesInputLabel}
                    </label>
                    <input
                      type="text"
                      required
                      value={coursesInput}
                      onChange={(e) => setCoursesInput(e.target.value)}
                      className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      {t.superAdmin.centerLogoLabel}
                    </label>
                    <div className="flex items-center gap-3">
                      <label className="min-h-[38px] inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium cursor-pointer text-slate-700 dark:text-slate-300">
                        <ImagePlus className="w-4 h-4 text-[#0943FF]" />
                        <span>{t.superAdmin.uploadLogo}</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={handleLogoFileChange}
                          className="hidden"
                        />
                      </label>
                      {logoUrl && (
                        <>
                          <img
                            src={logoUrl}
                            alt="Logo preview"
                            className="w-10 h-10 rounded-lg object-contain border border-slate-200 bg-white"
                          />
                          <button
                            type="button"
                            onClick={() => setLogoUrl('')}
                            className="text-xs text-red-600 hover:underline"
                          >
                            {t.superAdmin.removeLogo}
                          </button>
                        </>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500">{t.superAdmin.centerLogoHint}</p>
                  </div>

                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-3">
                    <div className="space-y-1">
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        {t.superAdmin.adminFullNameLabel}
                      </label>
                      <input
                        type="text"
                        required
                        maxLength={BLUEPRINT_LIMITS.NAME_MAX}
                        value={newAdminFullName}
                        onChange={(e) => setNewAdminFullName(e.target.value)}
                        className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                          {t.superAdmin.adminEmailLabel}
                        </label>
                        <input
                          type="text"
                          required
                          maxLength={BLUEPRINT_LIMITS.EMAIL_MAX}
                          value={newAdminEmail}
                          onChange={(e) => setNewAdminEmail(e.target.value)}
                          placeholder="admin_oxford или admin@center.tj"
                          className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                          {t.superAdmin.adminPhoneLabel}
                        </label>
                        <input
                          type="text"
                          maxLength={BLUEPRINT_LIMITS.PHONE_MAX}
                          value={newAdminPhone}
                          onChange={(e) => setNewAdminPhone(e.target.value)}
                          placeholder="+992 ..."
                          className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                        />
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                          {t.auth.passwordLabel}
                        </label>
                        <button
                          type="button"
                          onClick={() => setNewAdminPassword(generateStrongPassword(12))}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-[#0943FF] dark:text-[#60A5FA] hover:underline"
                        >
                          <RefreshCw className="w-3 h-3" />
                          <span>{t.superAdmin.generatePasswordBtn}</span>
                        </button>
                      </div>
                      <div className="relative">
                        <input
                          type={showNewAdminPass ? 'text' : 'password'}
                          required
                          minLength={8}
                          value={newAdminPassword}
                          onChange={(e) => setNewAdminPassword(e.target.value)}
                          className="w-full min-h-[42px] pl-3.5 pr-11 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                        />
                        <button
                          type="button"
                          onClick={() => setShowNewAdminPass((p) => !p)}
                          aria-label={showNewAdminPass ? t.auth.hidePassword : t.auth.showPassword}
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                        >
                          {showNewAdminPass ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>

                    <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={newAdminMustChangePass}
                        onChange={(e) => setNewAdminMustChangePass(e.target.checked)}
                        className="rounded border-slate-300 text-[#0943FF]"
                      />
                      <span>Потребовать смену пароля при первом входе</span>
                    </label>
                  </div>

                  <div className="flex items-center justify-end gap-3 pt-2">
                    <button
                      type="button"
                      onClick={() => setShowCreateCenter(false)}
                      className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-300"
                    >
                      {t.common.cancel}
                    </button>
                    <button
                      type="button"
                      onClick={handleWizardNextStep}
                      className="min-h-[42px] inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-[#0943FF] hover:bg-[#0132AB] text-white text-sm font-semibold"
                    >
                      <span>{t.common.next}</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                </>
              ) : (
                <>
                  {/* Step 2: Database Connection */}
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setCenterModalError(null);
                        setWizardStorageMode('dedicated');
                      }}
                      className={`p-3.5 rounded-xl border text-left transition-all space-y-1 ${
                        wizardStorageMode === 'dedicated'
                          ? 'border-[#0943FF] bg-[#EEF4FF]/70 dark:bg-blue-950/40 dark:border-blue-500'
                          : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-900'
                      }`}
                    >
                      <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                        <Database className="w-4 h-4 text-[#0943FF]" />
                        <span>{t.superAdmin.dbConnectBtn}</span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Отдельная база Firebase для этого центра
                      </p>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setCenterModalError(null);
                        setDedTestResult(null);
                        setWizardStorageMode('shared');
                      }}
                      className={`p-3.5 rounded-xl border text-left transition-all space-y-1 ${
                        wizardStorageMode === 'shared'
                          ? 'border-[#0943FF] bg-[#EEF4FF]/70 dark:bg-blue-950/40 dark:border-blue-500'
                          : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-900'
                      }`}
                    >
                      <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                        <HardDrive className="w-4 h-4 text-slate-600 dark:text-slate-300" />
                        <span>{t.superAdmin.dbSkipBtn}</span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Использовать общую базу данных платформы
                      </p>
                    </button>
                  </div>

                  {wizardStorageMode === 'dedicated' ? (
                    <div className="space-y-3 p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                            Firebase Project ID *
                          </label>
                          <input
                            type="text"
                            value={dedProjectId}
                            onChange={(e) => {
                              setDedProjectId(e.target.value);
                              setDedTestResult(null);
                            }}
                            placeholder="my-center-project"
                            className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono-tabular text-slate-900 dark:text-slate-100"
                          />
                        </div>

                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                            Firestore Database ID
                          </label>
                          <input
                            type="text"
                            value={dedDatabaseId}
                            onChange={(e) => {
                              setDedDatabaseId(e.target.value);
                              setDedTestResult(null);
                            }}
                            placeholder="(default)"
                            className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono-tabular text-slate-900 dark:text-slate-100"
                          />
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Web API Key *
                        </label>
                        <input
                          type="text"
                          value={dedApiKey}
                          onChange={(e) => {
                            setDedApiKey(e.target.value);
                            setDedTestResult(null);
                          }}
                          placeholder="AIzaSy..."
                          className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono-tabular text-slate-900 dark:text-slate-100"
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                            Auth Domain ({t.common.optional})
                          </label>
                          <input
                            type="text"
                            value={dedAuthDomain}
                            onChange={(e) => {
                              setDedAuthDomain(e.target.value);
                              setDedTestResult(null);
                            }}
                            placeholder="project.firebaseapp.com"
                            className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono-tabular text-slate-900 dark:text-slate-100"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                            App ID ({t.common.optional})
                          </label>
                          <input
                            type="text"
                            value={dedAppId}
                            onChange={(e) => {
                              setDedAppId(e.target.value);
                              setDedTestResult(null);
                            }}
                            placeholder="1:12345:web:abc"
                            className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono-tabular text-slate-900 dark:text-slate-100"
                          />
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Service Account JSON ({t.common.optional}, шифруется на сервере)
                        </label>
                        <textarea
                          rows={2}
                          value={dedServiceAccountJson}
                          onChange={(e) => {
                            setDedServiceAccountJson(e.target.value);
                            setDedTestResult(null);
                          }}
                          placeholder='{"type":"service_account", ...}'
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-[11px] font-mono-tabular text-slate-900 dark:text-slate-100"
                        />
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <button
                          type="button"
                          disabled={testingDedDb}
                          onClick={handleTestWizardDedicatedDb}
                          className="min-h-[38px] inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl border border-[#0943FF] text-[#0943FF] dark:text-[#60A5FA] hover:bg-[#EEF4FF] dark:hover:bg-blue-950/40 text-xs font-semibold disabled:opacity-60"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${testingDedDb ? 'animate-spin' : ''}`} />
                          <span>Проверить подключение</span>
                        </button>
                      </div>

                      {dedTestResult && (
                        <div
                          className={`p-2.5 rounded-xl text-xs flex items-start gap-2 ${
                            dedTestResult.ok
                              ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-900'
                              : 'bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-200 border border-red-200 dark:border-red-900'
                          }`}
                        >
                          {dedTestResult.ok ? (
                            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                          ) : (
                            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                          )}
                          <span>{dedTestResult.message}</span>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      Центр будет создан с режимом <strong>Общая БД</strong>. После сохранения
                      платформа автоматически создаст одноразовый код активации (например,{' '}
                      <code className="font-mono-tabular font-semibold">H-1247</code>), который
                      понадобится администратору центра при первом входе.
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-3 pt-2">
                    <button
                      type="button"
                      disabled={savingCenter}
                      onClick={() => {
                        setCenterModalError(null);
                        setWizardStep(1);
                      }}
                      className="min-h-[42px] inline-flex items-center gap-1.5 px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-300"
                    >
                      <ArrowLeft className="w-4 h-4" />
                      <span>{t.common.back}</span>
                    </button>

                    <button
                      type="submit"
                      disabled={savingCenter || testingDedDb}
                      className="min-h-[42px] px-5 py-2 rounded-xl bg-[#0943FF] hover:bg-[#0132AB] text-white text-sm font-semibold disabled:opacity-60"
                    >
                      {savingCenter ? t.admin.saving : t.superAdmin.createCenterSubmit}
                    </button>
                  </div>
                </>
              )}
            </form>
          </div>
        </div>
      )}

      {/* Modal: Connect / Update Dedicated DB for existing center */}
      {dbModalCenter && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                  {t.superAdmin.dbStepTitle}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {dbModalCenter.name}
                </p>
              </div>
              <button
                type="button"
                disabled={savingEditDb}
                onClick={() => setDbModalCenter(null)}
                aria-label={t.common.close}
                className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-slate-400"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {dbModalCenter.storageMode !== 'dedicated' && (
              <div className="p-3 rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 text-xs leading-relaxed">
                Внимание: при переключении с общей БД на отдельную существующие записи в общей
                базе не переносятся автоматически; новые данные центра будут записываться в новую
                БД.
              </div>
            )}

            <form onSubmit={handleSaveCenterDedicatedDb} className="space-y-3">
              {editDbError && (
                <div className="p-3 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-900 dark:text-red-200 text-xs flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
                  <span>{editDbError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Firebase Project ID *
                  </label>
                  <input
                    type="text"
                    required
                    value={editDedProjectId}
                    onChange={(e) => {
                      setEditDedProjectId(e.target.value);
                      setEditDedTestResult(null);
                    }}
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono-tabular text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Firestore Database ID
                  </label>
                  <input
                    type="text"
                    value={editDedDatabaseId}
                    onChange={(e) => {
                      setEditDedDatabaseId(e.target.value);
                      setEditDedTestResult(null);
                    }}
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono-tabular text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Web API Key *
                </label>
                <input
                  type="text"
                  required
                  value={editDedApiKey}
                  onChange={(e) => {
                    setEditDedApiKey(e.target.value);
                    setEditDedTestResult(null);
                  }}
                  className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono-tabular text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    Auth Domain ({t.common.optional})
                  </label>
                  <input
                    type="text"
                    value={editDedAuthDomain}
                    onChange={(e) => {
                      setEditDedAuthDomain(e.target.value);
                      setEditDedTestResult(null);
                    }}
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono-tabular text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    App ID ({t.common.optional})
                  </label>
                  <input
                    type="text"
                    value={editDedAppId}
                    onChange={(e) => {
                      setEditDedAppId(e.target.value);
                      setEditDedTestResult(null);
                    }}
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono-tabular text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Service Account JSON ({t.common.optional})
                </label>
                <textarea
                  rows={2}
                  value={editDedServiceAccountJson}
                  onChange={(e) => {
                    setEditDedServiceAccountJson(e.target.value);
                    setEditDedTestResult(null);
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-[11px] font-mono-tabular text-slate-900 dark:text-slate-100"
                />
              </div>

              <button
                type="button"
                disabled={editTestingDedDb}
                onClick={handleTestEditDedicatedDb}
                className="min-h-[38px] inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl border border-[#0943FF] text-[#0943FF] dark:text-[#60A5FA] hover:bg-[#EEF4FF] dark:hover:bg-blue-950/40 text-xs font-semibold disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${editTestingDedDb ? 'animate-spin' : ''}`} />
                <span>Проверить подключение</span>
              </button>

              {editDedTestResult && (
                <div
                  className={`p-2.5 rounded-xl text-xs flex items-start gap-2 ${
                    editDedTestResult.ok
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-900'
                      : 'bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-200 border border-red-200 dark:border-red-900'
                  }`}
                >
                  {editDedTestResult.ok ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  )}
                  <span>{editDedTestResult.message}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  disabled={savingEditDb}
                  onClick={() => setDbModalCenter(null)}
                  className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-300"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={savingEditDb || editTestingDedDb}
                  className="min-h-[42px] px-5 py-2 rounded-xl bg-[#0943FF] hover:bg-[#0132AB] text-white text-sm font-semibold disabled:opacity-60"
                >
                  {savingEditDb ? t.admin.saving : t.common.save}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Center Users & Password Management */}
      {usersModalCenter && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-2xl rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-6 space-y-4 max-h-[90vh] flex flex-col">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                  {t.superAdmin.manageUsersPasswordsBtn}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {usersModalCenter.name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setUsersModalCenter(null)}
                aria-label={t.common.close}
                className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-slate-400"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={usersModalSearch}
                onChange={(e) => setUsersModalSearch(e.target.value)}
                placeholder={t.common.search}
                className="w-full min-h-[40px] pl-10 pr-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 border border-slate-100 dark:border-slate-800 rounded-xl">
              {centerUsersFiltered.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  {t.common.noData}
                </div>
              ) : (
                centerUsersFiltered.map((u) => (
                  <div
                    key={u.uid}
                    className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {u.fullName}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                          {t.roles[u.role]}
                        </span>
                      </div>
                      <div className="text-xs font-mono-tabular text-slate-500 dark:text-slate-400 truncate">
                        {u.email}
                      </div>
                    </div>

                    {!u.uid.startsWith('demo_') && !u.uid.startsWith('pending_') && (
                      <button
                        type="button"
                        onClick={() => openChangePasswordModal(u)}
                        className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-[#0943FF] dark:text-[#60A5FA] shrink-0"
                      >
                        <Lock className="w-3.5 h-3.5" />
                        <span>{t.superAdmin.changePasswordBtn}</span>
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal: Change Password (Admin / Teacher / Student) */}
      {passwordModalUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-6 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                  {t.superAdmin.changePasswordBtn}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {passwordModalUser.fullName} ({passwordModalUser.email})
                </p>
              </div>
              <button
                type="button"
                disabled={savingUserPassword}
                onClick={() => setPasswordModalUser(null)}
                aria-label={t.common.close}
                className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-slate-400"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSuperAdminChangeUserPassword} className="space-y-4">
              {passwordModalError && (
                <div className="p-3 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-900 dark:text-red-200 text-xs flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
                  <span>{passwordModalError}</span>
                </div>
              )}

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                    {t.forcePassword.newPassword}
                  </label>
                  <button
                    type="button"
                    onClick={() => setNewUserPassword(generateStrongPassword(12))}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#0943FF] dark:text-[#60A5FA] hover:underline"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>{t.superAdmin.generatePasswordBtn}</span>
                  </button>
                </div>
                <div className="relative">
                  <input
                    type={showUserPassInput ? 'text' : 'password'}
                    required
                    minLength={8}
                    value={newUserPassword}
                    onChange={(e) => setNewUserPassword(e.target.value)}
                    className="w-full min-h-[42px] pl-3.5 pr-11 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={() => setShowUserPassInput((p) => !p)}
                    aria-label={showUserPassInput ? t.auth.hidePassword : t.auth.showPassword}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                  >
                    {showUserPassInput ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={mustChangeOnNextLogin}
                  onChange={(e) => setMustChangeOnNextLogin(e.target.checked)}
                  className="rounded border-slate-300 text-[#0943FF]"
                />
                <span>Потребовать смену пароля при следующем входе</span>
              </label>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  disabled={savingUserPassword}
                  onClick={() => setPasswordModalUser(null)}
                  className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-300"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={savingUserPassword}
                  className="min-h-[42px] px-5 py-2 rounded-xl bg-[#0943FF] hover:bg-[#0132AB] text-white text-sm font-semibold disabled:opacity-60"
                >
                  {savingUserPassword ? t.admin.saving : t.common.save}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Assign Additional Admin */}
      {adminModalCenter && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 p-6 space-y-5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between gap-4">
              <div>
                <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                  {t.superAdmin.assignAdminTitle}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {adminModalCenter.name}
                </p>
              </div>
              <button
                type="button"
                disabled={savingAdmin}
                onClick={() => setAdminModalCenter(null)}
                aria-label={t.common.close}
                className="min-w-[38px] min-h-[38px] flex items-center justify-center rounded-lg text-slate-400"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleAssignAdmin} className="space-y-4">
              {adminModalError && (
                <div className="p-3 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 text-red-900 dark:text-red-200 text-xs flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
                  <span>{adminModalError}</span>
                </div>
              )}

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t.superAdmin.adminFullNameLabel}
                </label>
                <input
                  type="text"
                  required
                  maxLength={BLUEPRINT_LIMITS.NAME_MAX}
                  value={adminFullName}
                  onChange={(e) => setAdminFullName(e.target.value)}
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t.superAdmin.adminEmailLabel}
                </label>
                <input
                  type="text"
                  required
                  maxLength={BLUEPRINT_LIMITS.EMAIL_MAX}
                  value={adminEmail}
                  onChange={(e) => setAdminEmail(e.target.value)}
                  placeholder="admin_login или admin@center.tj"
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  {t.superAdmin.adminPhoneLabel}
                </label>
                <input
                  type="text"
                  maxLength={BLUEPRINT_LIMITS.PHONE_MAX}
                  value={adminPhone}
                  onChange={(e) => setAdminPhone(e.target.value)}
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                />
              </div>

              {!adminUidInput.trim() && (
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                      {t.auth.passwordLabel}
                    </label>
                    <button
                      type="button"
                      onClick={() => setAdminPasswordInput(generateStrongPassword(12))}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#0943FF] dark:text-[#60A5FA] hover:underline"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>{t.superAdmin.generatePasswordBtn}</span>
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      type={showAssignAdminPass ? 'text' : 'password'}
                      value={adminPasswordInput}
                      onChange={(e) => setAdminPasswordInput(e.target.value)}
                      className="w-full min-h-[42px] pl-3.5 pr-11 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={() => setShowAssignAdminPass((p) => !p)}
                      aria-label={showAssignAdminPass ? t.auth.hidePassword : t.auth.showPassword}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                    >
                      {showAssignAdminPass ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>
              )}

              <div className="space-y-1">
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Firebase UID ({t.common.optional})
                </label>
                <input
                  type="text"
                  value={adminUidInput}
                  onChange={(e) => setAdminUidInput(e.target.value)}
                  className="w-full min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-mono-tabular text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  disabled={savingAdmin}
                  onClick={() => setAdminModalCenter(null)}
                  className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-700 dark:text-slate-300"
                >
                  {t.common.cancel}
                </button>
                <button
                  type="submit"
                  disabled={savingAdmin}
                  className="min-h-[42px] px-5 py-2 rounded-xl bg-[#0943FF] hover:bg-[#0132AB] text-white text-sm font-semibold disabled:opacity-60"
                >
                  {savingAdmin ? t.admin.saving : t.common.save}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Setup 2FA TOTP */}
      {showMfaModal && auth.currentUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg max-h-[92vh] overflow-y-auto relative">
            <button
              type="button"
              onClick={() => setShowMfaModal(false)}
              className="absolute right-4 top-4 z-10 min-w-[36px] min-h-[36px] flex items-center justify-center rounded-lg bg-white/90 dark:bg-slate-800 text-slate-500"
            >
              <X className="w-5 h-5" />
            </button>
            <SuperAdminTotpEnrollView
              firebaseUser={auth.currentUser}
              onEnrolled={() => {
                setMfaEnrolled(true);
                setShowMfaModal(false);
              }}
            />
          </div>
        </div>
      )}

      {/* One-time Credentials & Activation Code Modal */}
      {tempPwdModal && (
        <TempPasswordModal
          isOpen={true}
          fullName={tempPwdModal.fullName}
          email={tempPwdModal.email}
          tempPassword={tempPwdModal.tempPassword}
          activationCode={tempPwdModal.activationCode}
          activationExpiresAtLabel={tempPwdModal.activationExpiresAtLabel}
          onClose={() => setTempPwdModal(null)}
        />
      )}

      {/* Confirm Archive Center */}
      {archiveConfirmCenter && (
        <ConfirmArchiveModal
          isOpen={true}
          title={t.superAdmin.deleteCenterConfirmTitle}
          description={t.superAdmin.deleteCenterConfirmDesc}
          entityName={archiveConfirmCenter.name}
          requiredExactText={archiveConfirmCenter.name}
          confirmLabel={t.superAdmin.softDeleteCenter}
          busy={busyConfirm}
          onCancel={() => setArchiveConfirmCenter(null)}
          onConfirm={handleSoftDeleteCenter}
        />
      )}

      {/* Confirm Permanent Delete Center */}
      {permDeleteCenter && (
        <ConfirmArchiveModal
          isOpen={true}
          title={t.superAdmin.permanentDeleteCenter}
          description={t.superAdmin.deleteCenterConfirmDesc}
          entityName={permDeleteCenter.name}
          requiredExactText={permDeleteCenter.name}
          confirmLabel={t.common.permanentDelete}
          dangerPermanent={true}
          busy={busyConfirm}
          onCancel={() => setPermDeleteCenter(null)}
          onConfirm={handlePermanentDeleteCenter}
        />
      )}
    </div>
  );
}
