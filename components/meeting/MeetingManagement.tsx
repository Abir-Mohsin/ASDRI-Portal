'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useApp, getDhakaDateTime } from '@/lib/store';
import {
  isAdministrativeRole,
  isDepartmentLeader,
  Meeting,
  MeetingDecision,
  AssignmentTargetScope,
  ActionTrackerItem,
  getActiveDepartmentSummaries,
  resolveScopedEmployees,
  NO_DEADLINE_SENTINEL,
  hasItemNoDeadline,
  formatDeadlineLabelBn,
} from '@/lib/types';
import {
  getBengaliDateInfo,
  getHijriDateInfo,
  toBnDigits,
} from '@/lib/calendar-utils';
import {
  PlusCircle,
  CheckCircle2,
  X,
  MapPin,
  Users,
  FileText,
  CalendarDays,
  Printer,
  Edit3,
  Trash2,
  Search,
  AlertTriangle,
  Check,
  AlertCircle,
  Building2,
  Globe,
  UserCheck,
} from 'lucide-react';

interface DecisionDraft {
  id?: string;
  decisionText: string;
  assignmentScope: AssignmentTargetScope;
  targetDepartment: string;
  assignedEmployeeIds: string[];
  assignedPersonName: string;
  deadline: string;
  hasNoDeadline: boolean;
  actionTrackerItemId?: string;
  showMultiPicker?: boolean;
}

export function MeetingManagement() {
  const {
    meetings,
    createMeeting,
    updateMeeting,
    deleteMeeting,
    actionTrackerItems,
    createActionTrackerItemsBatch,
    updateActionTrackerItem,
    employees,
    currentUser,
    focusedMeetingId,
    setFocusedMeetingId,
    setFocusedCalendarDate,
    setActiveNav,
    institutionalLeavePolicy,
  } = useApp();

  const { dateStr: todayStr } = getDhakaDateTime();
  const isAdmin = isAdministrativeRole(currentUser.role);
  const isLeader = isDepartmentLeader(currentUser.role);
  const canManageMeetings = isAdmin || isLeader;

  // Filter & Search
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'Scheduled' | 'Minutes_Added'>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [highlightedMeetingId, setHighlightedMeetingId] = useState<string | null>(null);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);

  // Create / Write-Minutes / Edit Modal
  const [showFormModal, setShowFormModal] = useState<boolean>(false);
  const [editingMeeting, setEditingMeeting] = useState<Meeting | null>(null);

  // Print Resolution Modal & Delete Confirm Modal
  const [printMeeting, setPrintMeeting] = useState<Meeting | null>(null);
  const [confirmDeleteMtg, setConfirmDeleteMtg] = useState<Meeting | null>(null);

  // Form Fields
  const [title, setTitle] = useState('');
  const [department, setDepartment] = useState('সকল বিভাগ');
  const [meetingType, setMeetingType] = useState('বিভাগীয় / প্রাতিষ্ঠানিক সভা');
  const [date, setDate] = useState(todayStr);
  const [startTime, setStartTime] = useState('10:00');
  const [endTime, setEndTime] = useState('11:30');
  const [venue, setVenue] = useState('ইনস্টিটিউট কনফারেন্স রুম');
  const [chairperson, setChairperson] = useState(currentUser.nameBn || currentUser.name);
  const [secretary, setSecretary] = useState('');
  const [agendaText, setAgendaText] = useState('');
  const [meetingNotes, setMeetingNotes] = useState('');
  const [invitedIds, setInvitedIds] = useState<string[]>([]);
  const [actualAttendeeIds, setActualAttendeeIds] = useState<string[]>([]);
  const [attendeeSearch, setAttendeeSearch] = useState('');

  const createEmptyDecision = (): DecisionDraft => ({
    decisionText: '',
    assignmentScope: 'individual',
    targetDepartment: '',
    assignedEmployeeIds: [],
    assignedPersonName: '',
    deadline: todayStr,
    hasNoDeadline: false,
    actionTrackerItemId: undefined,
    showMultiPicker: false,
  });

  const [decisionsList, setDecisionsList] = useState<DecisionDraft[]>([createEmptyDecision()]);

  const activeEmployees = useMemo(() => {
    const active = employees.filter((e) => e.status === 'Active');
    return active.length > 0 ? active : employees;
  }, [employees]);

  const departmentSummaries = useMemo(
    () => getActiveDepartmentSummaries(employees),
    [employees]
  );

  const departmentOptions = useMemo(() => {
    return ['সকল বিভাগ', ...departmentSummaries.map((d) => d.department)];
  }, [departmentSummaries]);

  const visibleMeetings = useMemo(() => {
    const base = canManageMeetings
      ? meetings
      : meetings.filter((m) => {
          const isInvited = m.invitedEmployeeIds?.includes(currentUser.id);
          const isAttended = m.actualAttendeeIds?.includes(currentUser.id);
          const isNamed = m.participants.some(
            (p) =>
              p.toLowerCase().includes(currentUser.name.toLowerCase()) ||
              (currentUser.nameBn && p.includes(currentUser.nameBn))
          );
          return Boolean(isInvited || isAttended || isNamed);
        });

    return [...base].sort((a, b) => b.date.localeCompare(a.date));
  }, [meetings, canManageMeetings, currentUser]);

  const scheduledPendingMeetings = useMemo(
    () => visibleMeetings.filter((m) => m.meetingStatus === 'Scheduled'),
    [visibleMeetings]
  );

  const overduePendingMeetings = useMemo(
    () => scheduledPendingMeetings.filter((m) => m.date <= todayStr),
    [scheduledPendingMeetings, todayStr]
  );

  const completedMinutesCount = useMemo(
    () => visibleMeetings.filter((m) => m.meetingStatus !== 'Scheduled').length,
    [visibleMeetings]
  );

  const filteredMeetings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return visibleMeetings.filter((m) => {
      const effectiveStatus = m.meetingStatus || 'Minutes_Added';
      if (statusFilter !== 'ALL' && effectiveStatus !== statusFilter) return false;
      if (q) {
        return (
          m.title.toLowerCase().includes(q) ||
          (m.department && m.department.toLowerCase().includes(q)) ||
          m.chairperson.toLowerCase().includes(q) ||
          m.venue.toLowerCase().includes(q) ||
          m.agenda.some((a) => a.toLowerCase().includes(q))
        );
      }
      return true;
    });
  }, [visibleMeetings, statusFilter, searchQuery]);

  const filteredModalEmployees = useMemo(() => {
    const q = attendeeSearch.trim().toLowerCase();
    return employees.filter((emp) => {
      if (!q) return true;
      return (
        emp.id.toLowerCase().includes(q) ||
        emp.name.toLowerCase().includes(q) ||
        (emp.nameBn && emp.nameBn.toLowerCase().includes(q)) ||
        emp.department.toLowerCase().includes(q)
      );
    });
  }, [employees, attendeeSearch]);

  const findLinkedTrackerForDecision = (
    m: Meeting,
    d: MeetingDecision
  ): ActionTrackerItem | undefined => {
    if (d.actionTrackerItemId) {
      const byId = actionTrackerItems.find((it) => it.id === d.actionTrackerItemId);
      if (byId) return byId;
    }
    const cleanDec = d.decisionText.trim();
    const cleanTitle = (m.title || '').trim();
    return actionTrackerItems.find(
      (it) =>
        it.title.trim() === cleanDec &&
        (it.meetingId === m.id || (it.meetingTitle || '').trim() === cleanTitle)
    );
  };

  const populateModalForMeeting = (m: Meeting) => {
    setEditingMeeting(m);
    setTitle(m.title);
    setDepartment(m.department || 'সকল বিভাগ');
    setMeetingType(m.meetingType || 'বিভাগীয় / প্রাতিষ্ঠানিক সভা');
    setDate(m.date);
    setStartTime(m.startTime || '10:00');
    setEndTime(m.endTime || '11:30');
    setVenue(m.venue || 'ইনস্টিটিউট কনফারেন্স রুম');
    setChairperson(m.chairperson || '');
    setSecretary(m.secretary || '');
    setAgendaText(m.agenda.join('\n'));
    setMeetingNotes(m.meetingNotes || '');
    const inv = m.invitedEmployeeIds || [];
    setInvitedIds(inv);
    // When opening Scheduled meeting for the first time to add minutes, default actual attendees to invited list
    setActualAttendeeIds(
      m.actualAttendeeIds && m.actualAttendeeIds.length > 0 ? m.actualAttendeeIds : inv
    );
    setAttendeeSearch('');

    if (m.finalDecisions.length > 0) {
      setDecisionsList(
        m.finalDecisions.map((d) => {
          const linkedTracker = findLinkedTrackerForDecision(m, d);
          const scope: AssignmentTargetScope =
            d.assignmentScope || linkedTracker?.targetScope || 'individual';
          const targetDept = d.targetDepartment || linkedTracker?.targetDepartment || '';
          const initialIds =
            d.assignedEmployeeIds && d.assignedEmployeeIds.length > 0
              ? d.assignedEmployeeIds
              : d.assignedEmployeeId && employees.some((e) => e.id === d.assignedEmployeeId)
              ? [d.assignedEmployeeId]
              : linkedTracker?.assignedEmployeeIds || [];
          const noDeadline = hasItemNoDeadline(d) || hasItemNoDeadline(linkedTracker);
          return {
            id: d.id,
            decisionText: d.decisionText,
            assignmentScope: scope,
            targetDepartment: targetDept,
            assignedEmployeeIds: initialIds,
            assignedPersonName: d.assignedEmployeeName,
            deadline:
              d.deadline && d.deadline !== NO_DEADLINE_SENTINEL ? d.deadline : m.date || todayStr,
            hasNoDeadline: noDeadline,
            actionTrackerItemId: linkedTracker?.id,
            showMultiPicker: initialIds.length > 1,
          };
        })
      );
    } else {
      setDecisionsList([createEmptyDecision()]);
    }
    setShowFormModal(true);
  };

  const openCreateModal = () => {
    setEditingMeeting(null);
    setTitle('');
    setDepartment(isAdmin ? 'সকল বিভাগ' : currentUser.department || 'সকল বিভাগ');
    setMeetingType('বিভাগীয় / প্রাতিষ্ঠানিক সভা');
    setDate(todayStr);
    setStartTime('10:00');
    setEndTime('11:30');
    setVenue('ইনস্টিটিউট কনফারেন্স রুম');
    setChairperson(currentUser.nameBn || currentUser.name);
    setSecretary('');
    setAgendaText('');
    setMeetingNotes('');
    setInvitedIds([]);
    setActualAttendeeIds([]);
    setAttendeeSearch('');
    setDecisionsList([createEmptyDecision()]);
    setShowFormModal(true);
  };

  // Deep-link handling when navigating from Calendar ("মিনিটস লিখুন / দেখুন")
  useEffect(() => {
    if (!focusedMeetingId) return;
    const targetId = focusedMeetingId;
    const timer = setTimeout(() => {
      const targetMtg = meetings.find((m) => m.id === targetId);
      if (targetMtg) {
        setStatusFilter('ALL');
        setHighlightedMeetingId(targetMtg.id);
        if (targetMtg.meetingStatus === 'Scheduled' && canManageMeetings) {
          populateModalForMeeting(targetMtg);
        }
      }
      setFocusedMeetingId(null);
    }, 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusedMeetingId, meetings, canManageMeetings]);

  const handleAddDecisionRow = () => {
    setDecisionsList((prev) => [...prev, createEmptyDecision()]);
  };

  const handleRemoveDecisionRow = (idx: number) => {
    setDecisionsList((prev) => prev.filter((_, i) => i !== idx));
  };

  const toggleAttendee = (empId: string) => {
    setActualAttendeeIds((prev) =>
      prev.includes(empId) ? prev.filter((id) => id !== empId) : [...prev, empId]
    );
  };

  const handleSaveMeetingForm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;

    const agendaArray = agendaText
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0);

    const validDrafts = decisionsList.filter((d) => d.decisionText.trim().length > 0);
    const nowTag = Date.now().toString().slice(-5);

    const batchToCreate: Array<{
      decisionIdx: number;
      payload: Omit<ActionTrackerItem, 'id' | 'createdAt' | 'serialNo'>;
    }> = [];
    let updatedTrackerCount = 0;

    const preliminaryDecisions: MeetingDecision[] = validDrafts.map((d, idx) => {
      const scope: AssignmentTargetScope = d.assignmentScope || 'individual';
      const targetDept =
        scope === 'department'
          ? (d.targetDepartment || departmentSummaries[0]?.department || '').trim()
          : undefined;

      const scopedEmployees = resolveScopedEmployees(
        {
          scope,
          targetDepartment: targetDept,
          selectedEmployeeIds: d.assignedEmployeeIds,
        },
        employees
      );

      let resolvedEmpIds = scopedEmployees.map((emp) => emp.id);
      if (scope === 'individual' && resolvedEmpIds.length === 0 && d.assignedPersonName.trim()) {
        const matchedByName = employees.find(
          (emp) =>
            emp.name.toLowerCase().includes(d.assignedPersonName.trim().toLowerCase()) ||
            (emp.nameBn && emp.nameBn.includes(d.assignedPersonName.trim()))
        );
        if (matchedByName) {
          resolvedEmpIds = [matchedByName.id];
        }
      }

      const resolvedName =
        scope === 'all'
          ? `সকল শিক্ষক ও স্টাফ (${toBnDigits(resolvedEmpIds.length)} জন)`
          : scope === 'department'
          ? `বিভাগ: ${targetDept || 'অনির্ধারিত'} (${toBnDigits(resolvedEmpIds.length)} জন)`
          : resolvedEmpIds.length > 0
          ? employees
              .filter((emp) => resolvedEmpIds.includes(emp.id))
              .map((emp) => emp.nameBn || emp.name)
              .join(', ')
          : d.assignedPersonName.trim() || 'সংশ্লিষ্ট দায়িত্বশীল';

      const existingTracker = d.actionTrackerItemId
        ? actionTrackerItems.find((it) => it.id === d.actionTrackerItemId)
        : undefined;

      const noDeadline = Boolean(d.hasNoDeadline);
      const resolvedDeadline = noDeadline ? NO_DEADLINE_SENTINEL : d.deadline || date;

      const trackerPayload: Omit<ActionTrackerItem, 'id' | 'createdAt' | 'serialNo'> = {
        title: d.decisionText.trim(),
        description: `${title.trim()} (${date}) সভায় গৃহীত সিদ্ধান্ত।`,
        targetScope: scope,
        targetDepartment: targetDept,
        assignedPersonText: resolvedName,
        assignedEmployeeIds: resolvedEmpIds,
        priority: 'মাঝারি',
        startDate: date,
        deadline: resolvedDeadline,
        hasNoDeadline: noDeadline,
        status: existingTracker?.status || 'শুরু হয়নি',
        progressPercentage: existingTracker?.progressPercentage ?? 0,
        meetingId: editingMeeting?.id,
        meetingTitle: title.trim(),
      };

      if (existingTracker) {
        updateActionTrackerItem(existingTracker.id, trackerPayload);
        updatedTrackerCount += 1;
      } else {
        batchToCreate.push({ decisionIdx: idx, payload: trackerPayload });
      }

      return {
        id:
          d.id ||
          `DEC-${nowTag}-${idx + 1}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`,
        decisionText: d.decisionText.trim(),
        assignmentScope: scope,
        targetDepartment: targetDept,
        assignedEmployeeId: resolvedEmpIds[0] || '',
        assignedEmployeeIds: resolvedEmpIds,
        assignedEmployeeName: resolvedName,
        deadline: resolvedDeadline,
        hasNoDeadline: noDeadline,
        supervisorId: currentUser.id,
        supervisorName: currentUser.nameBn || currentUser.name,
        actionTrackerItemId: existingTracker?.id,
      };
    });

    const createdTrackers =
      batchToCreate.length > 0
        ? createActionTrackerItemsBatch(batchToCreate.map((b) => b.payload))
        : [];

    const formattedDecisions: MeetingDecision[] = preliminaryDecisions.map((dec, idx) => {
      const batchIndex = batchToCreate.findIndex((b) => b.decisionIdx === idx);
      if (batchIndex >= 0 && createdTrackers[batchIndex]) {
        return {
          ...dec,
          actionTrackerItemId: createdTrackers[batchIndex].id,
        };
      }
      return dec;
    });

    const resolvedAttendeeIds = actualAttendeeIds.length > 0 ? actualAttendeeIds : invitedIds;
    const resolvedInvitedIds = invitedIds.length > 0 ? invitedIds : resolvedAttendeeIds;
    const participantNames = Array.from(
      new Set([...resolvedInvitedIds, ...resolvedAttendeeIds])
    ).map((id) => {
      const emp = employees.find((e) => e.id === id);
      return emp ? emp.nameBn || emp.name : id;
    });

    const hasMinutesContent =
      Boolean(meetingNotes.trim()) ||
      formattedDecisions.length > 0 ||
      actualAttendeeIds.length > 0;

    if (editingMeeting) {
      updateMeeting(editingMeeting.id, {
        title: title.trim(),
        meetingType: meetingType.trim() || 'বিভাগীয় / প্রাতিষ্ঠানিক সভা',
        date,
        startTime,
        endTime,
        venue: venue.trim() || 'ইনস্টিটিউট কনফারেন্স রুম',
        chairperson: chairperson.trim(),
        secretary: secretary.trim(),
        department: department.trim() || 'সকল বিভাগ',
        participants: participantNames,
        invitedEmployeeIds: resolvedInvitedIds,
        actualAttendeeIds: resolvedAttendeeIds,
        agenda: agendaArray,
        meetingNotes: meetingNotes.trim(),
        finalDecisions: formattedDecisions,
        approvalStatus: hasMinutesContent ? 'Published_Official' : editingMeeting.approvalStatus,
        meetingStatus: hasMinutesContent ? 'Minutes_Added' : editingMeeting.meetingStatus,
      });
    } else {
      createMeeting({
        title: title.trim(),
        meetingType: meetingType.trim() || 'বিভাগীয় / প্রাতিষ্ঠানিক সভা',
        date,
        startTime,
        endTime,
        venue: venue.trim() || 'ইনস্টিটিউট কনফারেন্স রুম',
        chairperson: chairperson.trim(),
        secretary: secretary.trim(),
        department: department.trim() || 'সকল বিভাগ',
        participants: participantNames,
        invitedEmployeeIds: resolvedInvitedIds,
        actualAttendeeIds: resolvedAttendeeIds,
        agenda: agendaArray,
        meetingNotes: meetingNotes.trim(),
        finalDecisions: formattedDecisions,
        approvalStatus: hasMinutesContent ? 'Published_Official' : 'Draft',
        meetingStatus: hasMinutesContent ? 'Minutes_Added' : 'Scheduled',
      });
    }

    if (createdTrackers.length > 0 || updatedTrackerCount > 0) {
      const parts: string[] = [];
      if (createdTrackers.length > 0) {
        parts.push(`${toBnDigits(createdTrackers.length)} টি নতুন/বকেয়া সিদ্ধান্ত দায়িত্বপ্রাপ্তদের ট্র্যাকারে পাঠানো হয়েছে`);
      }
      if (updatedTrackerCount > 0) {
        parts.push(`${toBnDigits(updatedTrackerCount)} টি সিদ্ধান্ত আপডেট করা হয়েছে`);
      }
      setSaveFeedback(`${parts.join(' এবং ')}।`);
      setTimeout(() => setSaveFeedback(null), 6000);
    }

    setShowFormModal(false);
    setEditingMeeting(null);
  };

  const getEmployeeName = (empId: string): string => {
    const emp = employees.find((e) => e.id === empId);
    return emp ? emp.nameBn || emp.name : empId;
  };

  return (
    <div className="space-y-4 font-serif">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white px-4 sm:px-5 py-3.5 rounded-xl border border-slate-200 shadow-2xs">
        <div className="flex items-center gap-2.5">
          <FileText className="w-5 h-5 text-emerald-900 shrink-0" />
          <h1 className="text-lg sm:text-xl font-bold text-slate-900">মিটিং ও কার্যবিবরণী</h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveNav('calendar')}
            className="px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer flex items-center gap-1.5"
          >
            <CalendarDays className="w-3.5 h-3.5 text-emerald-800" />
            <span>ক্যালেন্ডার</span>
          </button>

          {canManageMeetings && (
            <button
              type="button"
              onClick={openCreateModal}
              className="px-3.5 py-2 text-xs font-semibold text-white bg-emerald-900 hover:bg-emerald-800 rounded-lg transition-colors cursor-pointer flex items-center gap-1.5"
            >
              <PlusCircle className="w-3.5 h-3.5 text-amber-300" />
              <span>নতুন মিটিং</span>
            </button>
          )}
        </div>
      </div>

      {saveFeedback && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-emerald-950 font-semibold">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>{saveFeedback}</span>
          </div>
          <button
            type="button"
            onClick={() => setSaveFeedback(null)}
            className="text-emerald-700 hover:text-emerald-900 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Compact Pending Minutes Strip */}
      {canManageMeetings && scheduledPendingMeetings.length > 0 && (
        <div className="bg-amber-50/90 border border-amber-200 rounded-xl px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 text-amber-950 font-semibold">
            <AlertCircle className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              মিনিটস বাকি: <strong className="font-mono">{toBnDigits(scheduledPendingMeetings.length)}</strong> টি সভা
              {overduePendingMeetings.length > 0 && (
                <span className="text-rose-700 ml-1">
                  ({toBnDigits(overduePendingMeetings.length)} টি তারিখ অতিক্রান্ত)
                </span>
              )}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setStatusFilter('Scheduled')}
            className="px-2.5 py-1 rounded-md bg-amber-800 hover:bg-amber-900 text-white text-[11px] font-semibold cursor-pointer shrink-0"
          >
            দেখুন
          </button>
        </div>
      )}

      {/* Filter Tabs & Search */}
      <div className="bg-white p-3 rounded-xl border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <button
            type="button"
            onClick={() => setStatusFilter('ALL')}
            className={`px-3 py-1.5 rounded-lg font-semibold border cursor-pointer ${
              statusFilter === 'ALL'
                ? 'bg-emerald-900 text-white border-emerald-900'
                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
          >
            সব ({toBnDigits(visibleMeetings.length)})
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('Scheduled')}
            className={`px-3 py-1.5 rounded-lg font-semibold border cursor-pointer ${
              statusFilter === 'Scheduled'
                ? 'bg-purple-900 text-white border-purple-900'
                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
          >
            মিনিটস বাকি ({toBnDigits(scheduledPendingMeetings.length)})
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('Minutes_Added')}
            className={`px-3 py-1.5 rounded-lg font-semibold border cursor-pointer ${
              statusFilter === 'Minutes_Added'
                ? 'bg-emerald-800 text-white border-emerald-800'
                : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
          >
            সম্পন্ন ({toBnDigits(completedMinutesCount)})
          </button>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="মিটিং খুঁজুন..."
            className="w-full sm:w-56 pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 bg-slate-50 text-xs"
          />
        </div>
      </div>

      {/* Meetings List */}
      <div className="space-y-3">
        {filteredMeetings.length === 0 ? (
          <div className="bg-white rounded-xl border border-dashed border-slate-300 p-8 text-center space-y-1.5 text-xs text-slate-500">
            <p>কোনো মিটিং পাওয়া যায়নি।</p>
            {canManageMeetings && (
              <button
                type="button"
                onClick={openCreateModal}
                className="text-emerald-800 font-bold hover:underline cursor-pointer"
              >
                + নতুন মিটিং যুক্ত করুন
              </button>
            )}
          </div>
        ) : (
          filteredMeetings.map((meeting) => {
            const isScheduled = meeting.meetingStatus === 'Scheduled';
            const isHighlighted = highlightedMeetingId === meeting.id;
            const invitedList = meeting.invitedEmployeeIds || [];
            const attendedList = meeting.actualAttendeeIds || [];
            const memberNames =
              attendedList.length > 0
                ? attendedList.map(getEmployeeName)
                : invitedList.length > 0
                ? invitedList.map(getEmployeeName)
                : meeting.participants;

            return (
              <div
                key={meeting.id}
                className={`bg-white rounded-xl border p-4 sm:p-5 shadow-2xs space-y-3 transition-colors ${
                  isHighlighted
                    ? 'border-purple-600 ring-2 ring-purple-100'
                    : 'border-slate-200'
                }`}
              >
                {/* Top Row: Title + Meta + Actions */}
                <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px]">
                      <span
                        className={`inline-flex items-center gap-1 font-bold ${
                          isScheduled ? 'text-amber-800' : 'text-emerald-800'
                        }`}
                      >
                        <span
                          className={`w-2 h-2 rounded-full ${
                            isScheduled ? 'bg-amber-500' : 'bg-emerald-600'
                          }`}
                        />
                        {isScheduled ? 'মিনিটস বাকি' : 'সম্পন্ন'}
                      </span>

                      <span className="text-slate-300">·</span>
                      <span className="font-mono tabular-nums font-bold text-slate-800">
                        {meeting.date}
                      </span>

                      {(meeting.startTime || meeting.endTime) && (
                        <>
                          <span className="text-slate-300">·</span>
                          <span className="font-mono tabular-nums text-slate-600">
                            {meeting.startTime}
                            {meeting.endTime ? `-${meeting.endTime}` : ''}
                          </span>
                        </>
                      )}

                      {meeting.department && (
                        <>
                          <span className="text-slate-300">·</span>
                          <span className="font-semibold text-slate-700">{meeting.department}</span>
                        </>
                      )}

                      {meeting.venue && (
                        <>
                          <span className="text-slate-300">·</span>
                          <span className="text-slate-600 inline-flex items-center gap-1">
                            <MapPin className="w-3 h-3 text-slate-400" />
                            {meeting.venue}
                          </span>
                        </>
                      )}
                    </div>

                    <h2 className="text-base font-bold text-slate-900">{meeting.title}</h2>

                    {(meeting.chairperson || meeting.secretary) && (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-600">
                        {meeting.chairperson && (
                          <span>
                            সভাপতি: <strong className="text-slate-800">{meeting.chairperson}</strong>
                          </span>
                        )}
                        {meeting.secretary && (
                          <span>
                            সঞ্চালক: <strong className="text-slate-800">{meeting.secretary}</strong>
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Actions */}
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] shrink-0">
                    {canManageMeetings && (
                      <button
                        type="button"
                        onClick={() => populateModalForMeeting(meeting)}
                        className={`px-2.5 py-1.5 rounded-lg font-bold cursor-pointer inline-flex items-center gap-1 border ${
                          isScheduled
                            ? 'bg-purple-900 hover:bg-purple-800 text-white border-purple-900'
                            : 'bg-amber-50 hover:bg-amber-100 text-amber-900 border-amber-200'
                        }`}
                      >
                        <Edit3 className="w-3 h-3" />
                        <span>{isScheduled ? 'মিনিটস লিখুন' : 'সম্পাদনা'}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setFocusedCalendarDate(meeting.date);
                        setActiveNav('calendar');
                      }}
                      title="ক্যালেন্ডারে দেখুন"
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 font-semibold cursor-pointer inline-flex items-center gap-1"
                    >
                      <CalendarDays className="w-3 h-3 text-emerald-700" />
                      <span>ক্যালেন্ডার</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setPrintMeeting(meeting)}
                      title="প্রিন্ট"
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 font-semibold cursor-pointer inline-flex items-center gap-1"
                    >
                      <Printer className="w-3 h-3" />
                      <span>প্রিন্ট</span>
                    </button>

                    {canManageMeetings && (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteMtg(meeting)}
                        title="মুছুন"
                        className="p-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Attendees */}
                {memberNames.length > 0 && (
                  <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
                    <span className="font-bold text-slate-700 inline-flex items-center gap-1">
                      <Users className="w-3.5 h-3.5 text-emerald-800" />
                      {attendedList.length > 0
                        ? `উপস্থিত (${toBnDigits(attendedList.length)}):`
                        : `আমন্ত্রিত (${toBnDigits(memberNames.length)}):`}
                    </span>
                    <span className="text-slate-800">{memberNames.join(', ')}</span>
                  </div>
                )}

                {/* Agenda & Notes */}
                {(meeting.agenda.length > 0 || meeting.meetingNotes) && (
                  <div className="pt-2.5 border-t border-slate-100 grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    {meeting.agenda.length > 0 && (
                      <div className="space-y-1">
                        <strong className="text-slate-800 block">আলোচ্যসূচি:</strong>
                        <ul className="list-disc list-inside text-slate-600 space-y-0.5">
                          {meeting.agenda.map((item, i) => (
                            <li key={i}>{item}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {meeting.meetingNotes && (
                      <div className="space-y-1">
                        <strong className="text-slate-800 block">সারসংক্ষেপ:</strong>
                        <p className="text-slate-600 leading-relaxed whitespace-pre-line">
                          {meeting.meetingNotes}
                        </p>
                      </div>
                    )}
                  </div>
                )}

                {/* Decisions */}
                {meeting.finalDecisions.length > 0 && (
                  <div className="pt-2.5 border-t border-slate-100 space-y-1.5 text-xs">
                    <strong className="text-slate-800 block">
                      সিদ্ধান্ত ({toBnDigits(meeting.finalDecisions.length)}):
                    </strong>
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg bg-slate-50/60">
                      {meeting.finalDecisions.map((dec, idx) => {
                        const linkedItem = findLinkedTrackerForDecision(meeting, dec);
                        return (
                          <div
                            key={dec.id}
                            className="px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5"
                          >
                            <div className="font-semibold text-slate-900">
                              {toBnDigits(idx + 1)}. {dec.decisionText}
                            </div>
                            <div className="text-[11px] text-slate-600 shrink-0 flex flex-wrap items-center gap-2">
                              {dec.assignmentScope === 'all' && (
                                <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-900 border border-indigo-200 font-bold text-[10px]">
                                  সকলকে
                                </span>
                              )}
                              {dec.assignmentScope === 'department' && dec.targetDepartment && (
                                <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-900 border border-amber-200 font-bold text-[10px]">
                                  বিভাগ: {dec.targetDepartment}
                                </span>
                              )}
                              <span>{dec.assignedEmployeeName}</span>
                              <span className="text-slate-300">·</span>
                              {hasItemNoDeadline(dec) ? (
                                <span className="px-1.5 py-0.5 rounded bg-sky-50 text-sky-900 border border-sky-200 font-bold text-[10px]">
                                  চলমান (ডেটলাইন নেই)
                                </span>
                              ) : (
                                <span className="font-mono tabular-nums">{dec.deadline}</span>
                              )}
                              {linkedItem ? (
                                <span title="অ্যাকশন ট্র্যাকারে সিংক সম্পন্ন" className="inline-flex">
                                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
                                </span>
                              ) : (
                                <span
                                  className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 font-bold text-[10px]"
                                  title="সম্পাদনা করে সংরক্ষণ করলে ট্র্যাকারে সিংক হবে"
                                >
                                  ট্র্যাকারে সিংক বাকি
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* CREATE / WRITE-MINUTES / EDIT MEETING MODAL */}
      {showFormModal && canManageMeetings && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-4 sm:p-6 border border-slate-200 shadow-xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h3 className="text-base font-bold text-slate-900">
                {editingMeeting
                  ? editingMeeting.meetingStatus === 'Scheduled'
                    ? 'মিনিটস ও সিদ্ধান্ত লিখুন'
                    : 'মিনিটস সম্পাদনা'
                  : 'নতুন মিটিং ও মিনিটস'}
              </h3>
              <button
                type="button"
                onClick={() => setShowFormModal(false)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveMeetingForm} className="space-y-3.5 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">সভার শিরোনাম *</label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="সভার শিরোনাম লিখুন"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-slate-50 text-slate-900"
                />
              </div>

              {/* Department */}
              <div className="space-y-1">
                <label className="block font-bold text-slate-700">বিভাগ</label>
                <div className="flex flex-wrap gap-1.5">
                  {departmentOptions.map((dept) => (
                    <button
                      key={dept}
                      type="button"
                      onClick={() => setDepartment(dept)}
                      className={`px-2.5 py-1 rounded-md border text-[11px] font-semibold cursor-pointer ${
                        department === dept
                          ? 'bg-purple-900 text-white border-purple-900'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {dept}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">তারিখ *</label>
                  <input
                    type="date"
                    required
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-slate-50 text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">শুরু</label>
                  <input
                    type="time"
                    value={startTime}
                    onChange={(e) => setStartTime(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-slate-50 font-mono text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">শেষ</label>
                  <input
                    type="time"
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-slate-50 font-mono text-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">স্থান</label>
                  <input
                    type="text"
                    value={venue}
                    onChange={(e) => setVenue(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-slate-50 text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">সভাপতি</label>
                  <input
                    type="text"
                    value={chairperson}
                    onChange={(e) => setChairperson(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-slate-50 text-slate-900"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">সঞ্চালক</label>
                  <input
                    type="text"
                    value={secretary}
                    onChange={(e) => setSecretary(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-slate-50 text-slate-900"
                  />
                </div>
              </div>

              {/* Actual Attendance Check-in */}
              <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="font-bold text-slate-800 inline-flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-emerald-800" />
                    <span>উপস্থিত সদস্য ({toBnDigits(actualAttendeeIds.length)})</span>
                  </label>
                  <div className="flex items-center gap-1.5 text-[11px]">
                    {invitedIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setActualAttendeeIds(invitedIds)}
                        className="px-2 py-1 rounded bg-white border border-purple-200 text-purple-900 font-semibold cursor-pointer"
                      >
                        আমন্ত্রিত ({toBnDigits(invitedIds.length)})
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setActualAttendeeIds(employees.map((e) => e.id))}
                      className="px-2 py-1 rounded bg-white border border-slate-300 text-slate-700 font-semibold cursor-pointer"
                    >
                      সবাই
                    </button>
                    {actualAttendeeIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setActualAttendeeIds([])}
                        className="px-2 py-1 rounded bg-white border border-rose-200 text-rose-700 font-semibold cursor-pointer"
                      >
                        মুছুন
                      </button>
                    )}
                  </div>
                </div>

                <div className="relative">
                  <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={attendeeSearch}
                    onChange={(e) => setAttendeeSearch(e.target.value)}
                    placeholder="নাম খুঁজুন..."
                    className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                  />
                </div>

                <div className="max-h-36 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5 pr-1">
                  {filteredModalEmployees.map((emp) => {
                    const checked = actualAttendeeIds.includes(emp.id);
                    const wasInvited = invitedIds.includes(emp.id);
                    return (
                      <button
                        key={emp.id}
                        type="button"
                        onClick={() => toggleAttendee(emp.id)}
                        className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-left transition-colors cursor-pointer ${
                          checked
                            ? 'bg-emerald-900 text-white border-emerald-900'
                            : 'bg-white text-slate-800 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-[11px] truncate">
                            {emp.nameBn || emp.name}
                            {wasInvited && !checked ? ' (আমন্ত্রিত)' : ''}
                          </div>
                          <div
                            className={`text-[10px] truncate ${
                              checked ? 'text-emerald-200' : 'text-slate-500'
                            }`}
                          >
                            {emp.department}
                          </div>
                        </div>
                        <span
                          className={`w-4 h-4 rounded flex items-center justify-center shrink-0 border ${
                            checked
                              ? 'bg-amber-400 border-amber-400 text-slate-900'
                              : 'border-slate-300 bg-slate-50'
                          }`}
                        >
                          {checked && <Check className="w-3 h-3" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">আলোচ্যসূচি (প্রতি লাইনে একটি)</label>
                <textarea
                  rows={2}
                  value={agendaText}
                  onChange={(e) => setAgendaText(e.target.value)}
                  placeholder="আলোচ্য বিষয়..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-slate-50 text-slate-900"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">আলোচনার সারসংক্ষেপ *</label>
                <textarea
                  rows={3}
                  value={meetingNotes}
                  onChange={(e) => setMeetingNotes(e.target.value)}
                  placeholder="আলোচনার সারসংক্ষেপ লিখুন..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-slate-50 text-slate-900"
                />
              </div>

              {/* Decisions */}
              <div className="space-y-2.5 pt-2 border-t border-slate-100">
                <div className="flex items-center justify-between">
                  <label className="font-bold text-slate-800">
                    গৃহীত সিদ্ধান্ত ও দায়িত্ব ({toBnDigits(decisionsList.length)} টি)
                  </label>
                  <button
                    type="button"
                    onClick={handleAddDecisionRow}
                    className="text-emerald-800 hover:underline font-bold cursor-pointer inline-flex items-center gap-1"
                  >
                    <PlusCircle className="w-3.5 h-3.5" />
                    <span>+ সিদ্ধান্ত যোগ</span>
                  </button>
                </div>

                {decisionsList.map((d, index) => {
                  const deptInfo =
                    d.assignmentScope === 'department' && d.targetDepartment
                      ? departmentSummaries.find((s) => s.department === d.targetDepartment)
                      : undefined;
                  const isMissingInTracker = Boolean(editingMeeting && d.id && !d.actionTrackerItemId);

                  return (
                    <div
                      key={index}
                      className={`p-3 rounded-xl border space-y-2.5 ${
                        isMissingInTracker
                          ? 'bg-amber-50/60 border-amber-300'
                          : 'bg-slate-50 border-slate-200'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="px-2 py-0.5 rounded bg-emerald-900 text-white font-mono font-bold text-[10px]">
                            সিদ্ধান্ত #{toBnDigits(index + 1)}
                          </span>
                          {editingMeeting && (
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                                d.actionTrackerItemId
                                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                  : 'bg-amber-100 text-amber-900 border-amber-300'
                              }`}
                            >
                              {d.actionTrackerItemId
                                ? 'ট্র্যাকারে যুক্ত'
                                : 'আগে যায়নি — সেভ করলে সিংক হবে'}
                            </span>
                          )}
                        </div>
                        {decisionsList.length > 1 && (
                          <button
                            type="button"
                            onClick={() => handleRemoveDecisionRow(index)}
                            className="p-1 rounded border border-rose-200 bg-white text-rose-700 hover:bg-rose-50 cursor-pointer"
                            title="সিদ্ধান্ত সরান"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>

                      <input
                        type="text"
                        value={d.decisionText}
                        onChange={(e) => {
                          const copy = [...decisionsList];
                          copy[index] = { ...copy[index], decisionText: e.target.value };
                          setDecisionsList(copy);
                        }}
                        placeholder="সিদ্ধান্তের বিবরণ লিখুন..."
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-900"
                      />

                      {/* Target Scope Toggle */}
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-bold text-slate-700">দায়িত্বের ধরন নির্বাচন করুন:</div>
                        <div className="grid grid-cols-3 gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              const copy = [...decisionsList];
                              copy[index] = {
                                ...copy[index],
                                assignmentScope: 'individual',
                              };
                              setDecisionsList(copy);
                            }}
                            className={`px-2 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer inline-flex items-center justify-center gap-1 transition-colors ${
                              d.assignmentScope === 'individual'
                                ? 'bg-emerald-900 text-white border-emerald-900'
                                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            <UserCheck className="w-3 h-3" />
                            <span>নির্দিষ্ট ব্যক্তি</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              const defaultDept =
                                d.targetDepartment ||
                                (department !== 'সকল বিভাগ' ? department : '') ||
                                departmentSummaries[0]?.department ||
                                '';
                              const matchedDept = departmentSummaries.find(
                                (s) => s.department === defaultDept
                              );
                              const copy = [...decisionsList];
                              copy[index] = {
                                ...copy[index],
                                assignmentScope: 'department',
                                targetDepartment: defaultDept,
                                assignedEmployeeIds: matchedDept
                                  ? matchedDept.employees.map((e) => e.id)
                                  : [],
                                assignedPersonName: defaultDept
                                  ? `বিভাগ: ${defaultDept}`
                                  : '',
                              };
                              setDecisionsList(copy);
                            }}
                            className={`px-2 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer inline-flex items-center justify-center gap-1 transition-colors ${
                              d.assignmentScope === 'department'
                                ? 'bg-amber-800 text-white border-amber-800'
                                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            <Building2 className="w-3 h-3" />
                            <span>ডিপার্টমেন্ট ভিত্তিক</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              const copy = [...decisionsList];
                              copy[index] = {
                                ...copy[index],
                                assignmentScope: 'all',
                                assignedEmployeeIds: activeEmployees.map((e) => e.id),
                                assignedPersonName: `সকল শিক্ষক ও স্টাফ (${toBnDigits(activeEmployees.length)} জন)`,
                              };
                              setDecisionsList(copy);
                            }}
                            className={`px-2 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer inline-flex items-center justify-center gap-1 transition-colors ${
                              d.assignmentScope === 'all'
                                ? 'bg-indigo-900 text-white border-indigo-900'
                                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            <Globe className="w-3 h-3" />
                            <span>সকলকে (অল)</span>
                          </button>
                        </div>
                      </div>

                      {/* Scope-specific Picker + Deadline */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 items-start">
                        {d.assignmentScope === 'all' ? (
                          <div className="px-3 py-2 rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-950 text-[11px] font-semibold">
                            <div>
                              প্রতিষ্ঠানের সকল সক্রিয় শিক্ষক ও স্টাফ ({toBnDigits(activeEmployees.length)} জন)
                            </div>
                            <div className="text-[10px] text-indigo-700 mt-0.5">
                              ভবিষ্যতে নতুন কেউ যোগ হলেও স্বয়ংক্রিয়ভাবে দেখতে পাবেন।
                            </div>
                          </div>
                        ) : d.assignmentScope === 'department' ? (
                          <div className="space-y-1.5">
                            <select
                              value={d.targetDepartment}
                              onChange={(e) => {
                                const selectedDept = e.target.value;
                                const summary = departmentSummaries.find(
                                  (s) => s.department === selectedDept
                                );
                                const copy = [...decisionsList];
                                copy[index] = {
                                  ...copy[index],
                                  targetDepartment: selectedDept,
                                  assignedEmployeeIds: summary
                                    ? summary.employees.map((emp) => emp.id)
                                    : [],
                                  assignedPersonName: selectedDept
                                    ? `বিভাগ: ${selectedDept}`
                                    : '',
                                };
                                setDecisionsList(copy);
                              }}
                              className="w-full px-3 py-1.5 rounded-lg border border-amber-300 bg-white text-slate-900 font-semibold"
                            >
                              <option value="">ডিপার্টমেন্ট নির্বাচন করুন...</option>
                              {departmentSummaries.map((deptItem) => (
                                <option key={deptItem.department} value={deptItem.department}>
                                  {deptItem.department} ({toBnDigits(deptItem.count)} জন)
                                </option>
                              ))}
                            </select>
                            {d.targetDepartment && (
                              <div className="px-2.5 py-1.5 rounded bg-amber-50 border border-amber-200 text-[10px] text-amber-950">
                                <strong>{d.targetDepartment}</strong> বিভাগের বর্তমান{' '}
                                <strong>{toBnDigits(deptInfo?.count || 0)} জন</strong> ও ভবিষ্যৎ সকল সদস্য পাবেন।
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="space-y-1.5">
                            <div className="flex items-center gap-1.5">
                              <select
                                value={
                                  d.assignedEmployeeIds.length === 1
                                    ? d.assignedEmployeeIds[0]
                                    : ''
                                }
                                onChange={(e) => {
                                  const empId = e.target.value;
                                  const emp = employees.find((item) => item.id === empId);
                                  const copy = [...decisionsList];
                                  copy[index] = {
                                    ...copy[index],
                                    assignedEmployeeIds: empId ? [empId] : [],
                                    assignedPersonName: emp ? emp.nameBn || emp.name : '',
                                  };
                                  setDecisionsList(copy);
                                }}
                                className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-900"
                              >
                                <option value="">
                                  {d.assignedEmployeeIds.length > 1
                                    ? `${toBnDigits(d.assignedEmployeeIds.length)} জন নির্বাচিত`
                                    : 'দায়িত্বপ্রাপ্ত ব্যক্তি নির্বাচন...'}
                                </option>
                                {employees.map((emp) => (
                                  <option key={emp.id} value={emp.id}>
                                    {emp.nameBn || emp.name} ({emp.department})
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                onClick={() => {
                                  const copy = [...decisionsList];
                                  copy[index] = {
                                    ...copy[index],
                                    showMultiPicker: !copy[index].showMultiPicker,
                                  };
                                  setDecisionsList(copy);
                                }}
                                className={`px-2 py-1.5 rounded-lg border text-[10px] font-bold cursor-pointer shrink-0 ${
                                  d.showMultiPicker
                                    ? 'bg-emerald-900 text-white border-emerald-900'
                                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                                }`}
                              >
                                একাধিক ({toBnDigits(d.assignedEmployeeIds.length)})
                              </button>
                            </div>

                            {d.showMultiPicker && (
                              <div className="max-h-32 overflow-y-auto p-2 rounded-lg border border-slate-200 bg-white grid grid-cols-1 gap-1">
                                {employees.map((emp) => {
                                  const checked = d.assignedEmployeeIds.includes(emp.id);
                                  return (
                                    <button
                                      key={emp.id}
                                      type="button"
                                      onClick={() => {
                                        const copy = [...decisionsList];
                                        const currentIds = copy[index].assignedEmployeeIds || [];
                                        const updatedIds = checked
                                          ? currentIds.filter((id) => id !== emp.id)
                                          : [...currentIds, emp.id];
                                        const names = employees
                                          .filter((it) => updatedIds.includes(it.id))
                                          .map((it) => it.nameBn || it.name);
                                        copy[index] = {
                                          ...copy[index],
                                          assignedEmployeeIds: updatedIds,
                                          assignedPersonName: names.join(', '),
                                        };
                                        setDecisionsList(copy);
                                      }}
                                      className={`flex items-center justify-between gap-2 px-2 py-1 rounded text-[11px] border text-left cursor-pointer ${
                                        checked
                                          ? 'bg-emerald-900 text-white border-emerald-900'
                                          : 'bg-slate-50 text-slate-800 border-slate-200 hover:bg-slate-100'
                                      }`}
                                    >
                                      <span className="truncate">
                                        {emp.nameBn || emp.name} ({emp.department})
                                      </span>
                                      {checked && <Check className="w-3 h-3 shrink-0" />}
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        )}

                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <label className="block text-[10px] font-bold text-slate-600">
                              বাস্তবায়নের শেষ তারিখ (ডেডলাইন)
                            </label>
                            <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-sky-900 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={Boolean(d.hasNoDeadline)}
                                onChange={(e) => {
                                  const checked = e.target.checked;
                                  const copy = [...decisionsList];
                                  copy[index] = {
                                    ...copy[index],
                                    hasNoDeadline: checked,
                                    deadline:
                                      !checked && (!copy[index].deadline || copy[index].deadline === NO_DEADLINE_SENTINEL)
                                        ? date || todayStr
                                        : copy[index].deadline,
                                  };
                                  setDecisionsList(copy);
                                }}
                                className="rounded border-slate-300 text-sky-700 accent-sky-700"
                              />
                              <span>ডেটলাইন নেই (চলমান)</span>
                            </label>
                          </div>
                          {d.hasNoDeadline ? (
                            <div className="w-full px-3 py-1.5 rounded-lg border border-sky-200 bg-sky-50 text-sky-900 font-semibold text-xs">
                              চলমান সিদ্ধান্ত — নির্দিষ্ট ডেডলাইন প্রযোজ্য নয়
                            </div>
                          ) : (
                            <input
                              type="date"
                              value={d.deadline}
                              onChange={(e) => {
                                const copy = [...decisionsList];
                                copy[index] = { ...copy[index], deadline: e.target.value };
                                setDecisionsList(copy);
                              }}
                              className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-900 font-mono"
                            />
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowFormModal(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 text-slate-700 font-semibold cursor-pointer"
                >
                  বাতিল
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-lg bg-emerald-900 hover:bg-emerald-800 text-white font-semibold cursor-pointer"
                >
                  সংরক্ষণ করুন
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* OFFICIAL RESOLUTION / PRINT PREVIEW MODAL */}
      {printMeeting && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-4 sm:p-7 border border-slate-200 shadow-xl space-y-5">
            <div className="flex items-center justify-between border-b border-slate-200 pb-4">
              <div>
                <div className="text-xs font-bold text-emerald-900">
                  আস-সুন্নাহ দাওয়াহ অ্যান্ড রিসার্চ ইনস্টিটিউট (ASDRI)
                </div>
                <h3 className="text-lg font-bold text-slate-900 mt-0.5">সভার কার্যবিবরণী</h3>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="px-3 py-1.5 rounded-lg bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>প্রিন্ট</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPrintMeeting(null)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="space-y-4 text-xs text-slate-800">
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                <div className="text-base font-bold text-slate-900">{printMeeting.title}</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1 text-slate-600">
                  <div>
                    তারিখ: <strong className="font-mono text-slate-900">{printMeeting.date}</strong> (
                    {getBengaliDateInfo(printMeeting.date).formattedFull} ·{' '}
                    {getHijriDateInfo(
                      printMeeting.date,
                      institutionalLeavePolicy.hijriOffsetDays || 0
                    ).formattedShort}
                    )
                  </div>
                  <div>
                    সময়:{' '}
                    <strong className="font-mono text-slate-900">
                      {printMeeting.startTime} - {printMeeting.endTime}
                    </strong>
                  </div>
                  <div>
                    বিভাগ: <strong className="text-slate-900">{printMeeting.department || 'প্রশাসন'}</strong>
                  </div>
                  <div>
                    স্থান: <strong className="text-slate-900">{printMeeting.venue}</strong>
                  </div>
                  <div>
                    সভাপতি: <strong className="text-slate-900">{printMeeting.chairperson}</strong>
                  </div>
                  {printMeeting.secretary && (
                    <div>
                      সঞ্চালক: <strong className="text-slate-900">{printMeeting.secretary}</strong>
                    </div>
                  )}
                </div>
              </div>

              <div>
                <h4 className="font-bold text-slate-900 mb-1.5">উপস্থিত সদস্যবৃন্দ:</h4>
                <div className="flex flex-wrap gap-1.5">
                  {(printMeeting.actualAttendeeIds && printMeeting.actualAttendeeIds.length > 0
                    ? printMeeting.actualAttendeeIds.map(getEmployeeName)
                    : printMeeting.invitedEmployeeIds && printMeeting.invitedEmployeeIds.length > 0
                    ? printMeeting.invitedEmployeeIds.map(getEmployeeName)
                    : printMeeting.participants
                  ).map((name, i) => (
                    <span
                      key={i}
                      className="px-2.5 py-1 rounded border border-slate-200 bg-slate-50 font-medium"
                    >
                      {toBnDigits(i + 1)}. {name}
                    </span>
                  ))}
                </div>
              </div>

              {printMeeting.agenda.length > 0 && (
                <div>
                  <h4 className="font-bold text-slate-900 mb-1">আলোচ্যসূচি:</h4>
                  <ol className="list-decimal list-inside space-y-1 text-slate-700">
                    {printMeeting.agenda.map((a, idx) => (
                      <li key={idx}>{a}</li>
                    ))}
                  </ol>
                </div>
              )}

              {printMeeting.meetingNotes && (
                <div>
                  <h4 className="font-bold text-slate-900 mb-1">সারসংক্ষেপ:</h4>
                  <p className="p-3 rounded-lg border border-slate-200 bg-white leading-relaxed whitespace-pre-line">
                    {printMeeting.meetingNotes}
                  </p>
                </div>
              )}

              {printMeeting.finalDecisions.length > 0 && (
                <div>
                  <h4 className="font-bold text-slate-900 mb-1.5">গৃহীত সিদ্ধান্ত:</h4>
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[460px] text-left border border-slate-200 rounded-lg overflow-hidden">
                      <thead className="bg-slate-100 text-slate-800 font-bold">
                        <tr>
                          <th className="p-2.5 border-b border-slate-200">ক্রম</th>
                          <th className="p-2.5 border-b border-slate-200">সিদ্ধান্ত</th>
                          <th className="p-2.5 border-b border-slate-200">দায়িত্বপ্রাপ্ত</th>
                          <th className="p-2.5 border-b border-slate-200">ডেডলাইন</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {printMeeting.finalDecisions.map((dec, idx) => (
                          <tr key={dec.id}>
                            <td className="p-2.5 font-mono">{toBnDigits(idx + 1)}</td>
                            <td className="p-2.5 font-semibold text-slate-900">{dec.decisionText}</td>
                            <td className="p-2.5">{dec.assignedEmployeeName}</td>
                            <td className="p-2.5 font-mono">
                              {formatDeadlineLabelBn(dec.deadline, dec.hasNoDeadline)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* CONFIRM DELETE MEETING MODAL */}
      {confirmDeleteMtg && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 border border-slate-200 shadow-xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-xl bg-rose-50 text-rose-700 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-slate-900">মিটিং মুছে ফেলবেন?</h3>
                <p className="text-xs text-slate-600">
                  <strong>&ldquo;{confirmDeleteMtg.title}&rdquo;</strong> ({confirmDeleteMtg.date}) মুছে ফেলা হবে।
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 text-xs">
              <button
                type="button"
                onClick={() => setConfirmDeleteMtg(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-slate-700 font-semibold cursor-pointer"
              >
                বাতিল
              </button>
              <button
                type="button"
                onClick={() => {
                  deleteMeeting(confirmDeleteMtg.id);
                  setConfirmDeleteMtg(null);
                }}
                className="px-4 py-2 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-semibold cursor-pointer"
              >
                মুছে ফেলুন
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
