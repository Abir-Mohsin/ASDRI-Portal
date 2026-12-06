'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { useApp, getDhakaDateTime } from '@/lib/store';
import {
  CalendarEvent,
  CalendarEventCategory,
  CalendarEventVisibility,
  Employee,
  isAdministrativeRole,
  isDepartmentLeader,
  isPersonalCalendarEvent,
  isCalendarEventOwnedByUser,
  isCalendarEventVisibleToUser,
  isCalendarEventBusyMaskedForUser,
  getEffectiveYearlyPolicySnapshot,
} from '@/lib/types';
import { exportEmployeeLeaveSummaryToExcel } from '@/lib/export-utils';
import {
  GREGORIAN_MONTHS_BN,
  WEEKDAYS_SHORT_BN,
  toBnDigits,
  formatIsoDate,
  getBengaliDateInfo,
  getHijriDateInfo,
  getGregorianDateFullBn,
  getDayOperationalStatus,
  getCategoryLabelBn,
  getCategoryBadgeStyle,
  getCalendarEventDisplayTitle,
  getCalendarEventVisibilityLabelBn,
  enumerateDateRange,
} from '@/lib/calendar-utils';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  PlusCircle,
  Edit3,
  Trash2,
  Download,
  Printer,
  Search,
  Sliders,
  CheckCircle2,
  X,
  Clock,
  MapPin,
  Users,
  RotateCcw,
  FileText,
  ArrowRight,
  Check,
  AlertTriangle,
  Lock,
  EyeOff,
  Globe,
  FileSpreadsheet,
  Sparkles,
} from 'lucide-react';
import * as XLSX from 'xlsx';

type CalendarTab = 'month' | 'year' | 'list' | 'leave-policy';

interface AnnualCalendarProps {
  initialTab?: CalendarTab;
}

export function AnnualCalendar({ initialTab = 'month' }: AnnualCalendarProps) {
  const {
    currentUser,
    employees,
    policy,
    updatePolicy,
    calendarEvents,
    createCalendarEvent,
    createCalendarEventsBatch,
    updateCalendarEvent,
    deleteCalendarEvent,
    meetings,
    scheduleMeetingFromCalendar,
    updateMeeting,
    setActiveNav,
    setFocusedMeetingId,
    focusedCalendarDate,
    setFocusedCalendarDate,
    institutionalLeavePolicy,
    getEmployeeLeaveBalance,
    getAvailableLeaveYears,
    updateInstitutionalLeavePolicy,
    activateNewLeaveYear,
    updateEmployeeLeaveQuota,
  } = useApp();

  const isAdmin = isAdministrativeRole(currentUser.role);
  const isLeader = isDepartmentLeader(currentUser.role);
  const canScheduleMeeting = isAdmin || isLeader;
  const canCreatePersonalEvent = Boolean(currentUser.id);
  const { dateStr: todayStr } = getDhakaDateTime();
  const initialDateTarget = focusedCalendarDate || todayStr;
  const [initY, initM] = initialDateTarget.split('-').map(Number);
  const [todayYear, todayMonth] = todayStr.split('-').map(Number);

  const [activeTab, setActiveTab] = useState<CalendarTab>(
    initialTab === 'leave-policy' && !isAdmin ? 'month' : initialTab
  );
  const [selectedYear, setSelectedYear] = useState<number>(initY || todayYear || 2026);
  const [selectedMonth, setSelectedMonth] = useState<number>((initM || todayMonth || 1) - 1); // 0-11
  const [selectedDate, setSelectedDate] = useState<string>(initialDateTarget);

  // Google Calendar-style Layer Filter Toggles
  const [showInstitutionalLayer, setShowInstitutionalLayer] = useState<boolean>(true);
  const [showMyPersonalLayer, setShowMyPersonalLayer] = useState<boolean>(true);
  const [showSharedBusyLayer, setShowSharedBusyLayer] = useState<boolean>(true);

  useEffect(() => {
    if (!focusedCalendarDate) return;
    const target = focusedCalendarDate;
    const timer = setTimeout(() => {
      const [fy, fm] = target.split('-').map(Number);
      if (fy && fm) {
        setSelectedYear(fy);
        setSelectedMonth(fm - 1);
      }
      setSelectedDate(target);
      setActiveTab('month');
      setFocusedCalendarDate(null);
    }, 0);
    return () => clearTimeout(timer);
  }, [focusedCalendarDate, setFocusedCalendarDate]);

  // Filters for List view
  const [listCategoryFilter, setListCategoryFilter] = useState<'ALL' | CalendarEventCategory>('ALL');
  const [listMonthFilter, setListMonthFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Add / Edit Event Modal State
  const [showEventModal, setShowEventModal] = useState<boolean>(false);
  const [editingEventId, setEditingEventId] = useState<string | null>(null);
  const [evTitle, setEvTitle] = useState<string>('');
  const [evCategory, setEvCategory] = useState<CalendarEventCategory>('Holiday');
  const [evVisibility, setEvVisibility] = useState<CalendarEventVisibility>('private');
  const [evIsBusy, setEvIsBusy] = useState<boolean>(true);
  const [evStartDate, setEvStartDate] = useState<string>(todayStr);
  const [evEndDate, setEvEndDate] = useState<string>(todayStr);
  const [evTimeLabel, setEvTimeLabel] = useState<string>('');
  const [evLocation, setEvLocation] = useState<string>('');
  const [evDescription, setEvDescription] = useState<string>('');
  const [evBatchRows, setEvBatchRows] = useState<
    Array<{ title: string; startDate: string; endDate: string }>
  >([{ title: '', startDate: todayStr, endDate: todayStr }]);

  // Meeting-specific fields inside Add/Edit Modal
  const [evDepartment, setEvDepartment] = useState<string>('সকল বিভাগ');
  const [evStartTime, setEvStartTime] = useState<string>('10:00');
  const [evEndTime, setEvEndTime] = useState<string>('11:30');
  const [evChairperson, setEvChairperson] = useState<string>(currentUser.nameBn || currentUser.name);
  const [evSecretary, setEvSecretary] = useState<string>('');
  const [evAgendaText, setEvAgendaText] = useState<string>('');
  const [evInvitedIds, setEvInvitedIds] = useState<string[]>([]);
  const [evParticipantSearch, setEvParticipantSearch] = useState<string>('');

  // Confirm delete modal state (replaces native confirm)
  const [confirmDeleteEv, setConfirmDeleteEv] = useState<CalendarEvent | null>(null);

  // Institutional Leave Policy Editor State (Admin only)
  const [policyInspectYear, setPolicyInspectYear] = useState<number>(institutionalLeavePolicy.year);
  const [draftPolicyYears, setDraftPolicyYears] = useState<number[]>([]);
  const [showActivateYearConfirm, setShowActivateYearConfirm] = useState<boolean>(false);
  const [lpYearLabel, setLpYearLabel] = useState<string>(institutionalLeavePolicy.academicYearLabel);
  const [lpClEnabled, setLpClEnabled] = useState<boolean>(institutionalLeavePolicy.casualLeaveEnabled);
  const [lpClDays, setLpClDays] = useState<number>(institutionalLeavePolicy.casualLeaveDefault);
  const [lpSlEnabled, setLpSlEnabled] = useState<boolean>(institutionalLeavePolicy.sickLeaveEnabled);
  const [lpSlDays, setLpSlDays] = useState<number>(institutionalLeavePolicy.sickLeaveDefault);
  const [lpElEnabled, setLpElEnabled] = useState<boolean>(institutionalLeavePolicy.earnedLeaveEnabled);
  const [lpElDays, setLpElDays] = useState<number>(institutionalLeavePolicy.earnedLeaveDefault);
  const [lpDlEnabled, setLpDlEnabled] = useState<boolean>(institutionalLeavePolicy.dutyLeaveEnabled);
  const [lpHijriOffset, setLpHijriOffset] = useState<-1 | 0 | 1>(institutionalLeavePolicy.hijriOffsetDays);
  const [lpSavedBanner, setLpSavedBanner] = useState<string | null>(null);

  const availablePolicyYears = useMemo(() => {
    const yrs = new Set<number>([
      ...getAvailableLeaveYears(),
      institutionalLeavePolicy.year,
      institutionalLeavePolicy.year + 1,
      ...draftPolicyYears,
    ]);
    return Array.from(yrs).sort((a, b) => a - b);
  }, [getAvailableLeaveYears, institutionalLeavePolicy.year, draftPolicyYears]);

  const handleSelectPolicyYear = (yr: number) => {
    const snap = getEffectiveYearlyPolicySnapshot(institutionalLeavePolicy, yr);
    setPolicyInspectYear(yr);
    setLpYearLabel(snap.academicYearLabel || `${toBnDigits(yr)} শিক্ষাবর্ষ`);
    setLpClEnabled(snap.casualLeaveEnabled);
    setLpClDays(snap.casualLeaveDefault);
    setLpSlEnabled(snap.sickLeaveEnabled);
    setLpSlDays(snap.sickLeaveDefault);
    setLpElEnabled(snap.earnedLeaveEnabled);
    setLpElDays(snap.earnedLeaveDefault);
    setLpDlEnabled(snap.dutyLeaveEnabled);
    setLpHijriOffset(institutionalLeavePolicy.hijriOffsetDays);
  };

  // Per-employee quota modal state
  const [empSearch, setEmpSearch] = useState<string>('');
  const [editingQuotaEmp, setEditingQuotaEmp] = useState<Employee | null>(null);
  const [quotaCl, setQuotaCl] = useState<number>(14);
  const [quotaSl, setQuotaSl] = useState<number>(10);
  const [quotaEl, setQuotaEl] = useState<number>(18);

  const hijriOffset = institutionalLeavePolicy.hijriOffsetDays;

  // Today's Tri-Date & Operational Status
  const todayBn = getBengaliDateInfo(todayStr);
  const todayHijri = getHijriDateInfo(todayStr, hijriOffset);
  const todayGregorianBn = getGregorianDateFullBn(todayStr);
  const todayStatus = getDayOperationalStatus(todayStr, policy, calendarEvents);

  const meetingsById = useMemo(() => {
    return new Map(meetings.map((m) => [m.id, m]));
  }, [meetings]);

  const departmentOptions = useMemo(() => {
    const unique = Array.from(new Set(employees.map((e) => e.department).filter(Boolean)));
    return ['সকল বিভাগ', ...unique];
  }, [employees]);

  const filteredModalEmployees = useMemo(() => {
    const q = evParticipantSearch.trim().toLowerCase();
    return employees.filter((emp) => {
      if (!q) return true;
      return (
        emp.id.toLowerCase().includes(q) ||
        emp.name.toLowerCase().includes(q) ||
        (emp.nameBn && emp.nameBn.toLowerCase().includes(q)) ||
        emp.department.toLowerCase().includes(q)
      );
    });
  }, [employees, evParticipantSearch]);

  // Privacy-filtered calendar events visible to the current user (never exposes others' private events)
  const visibleCalendarEvents = useMemo(
    () => calendarEvents.filter((ev) => isCalendarEventVisibleToUser(ev, currentUser.id)),
    [calendarEvents, currentUser.id]
  );

  // Layer counts for selected year
  const layerCounts = useMemo(() => {
    const yStr = String(selectedYear);
    const inYear = visibleCalendarEvents.filter(
      (ev) => ev.startDate.startsWith(yStr) || ev.endDate.startsWith(yStr)
    );
    let institutional = 0;
    let myPersonal = 0;
    let sharedBusy = 0;
    inYear.forEach((ev) => {
      if (!isPersonalCalendarEvent(ev)) {
        institutional++;
      } else if (isCalendarEventOwnedByUser(ev, currentUser.id)) {
        myPersonal++;
      } else {
        sharedBusy++;
      }
    });
    return { institutional, myPersonal, sharedBusy };
  }, [visibleCalendarEvents, selectedYear, currentUser.id]);

  // Layer-filtered events shown across Month, Year, List views
  const filteredCalendarEvents = useMemo(
    () =>
      visibleCalendarEvents.filter((ev) => {
        if (!isPersonalCalendarEvent(ev)) return showInstitutionalLayer;
        if (isCalendarEventOwnedByUser(ev, currentUser.id)) return showMyPersonalLayer;
        return showSharedBusyLayer;
      }),
    [
      visibleCalendarEvents,
      currentUser.id,
      showInstitutionalLayer,
      showMyPersonalLayer,
      showSharedBusyLayer,
    ]
  );

  const getLayerEventsForDate = (dStr: string) =>
    filteredCalendarEvents.filter((ev) => ev.startDate <= dStr && ev.endDate >= dStr);

  // Selected Date Inspector Info
  const selectedBn = getBengaliDateInfo(selectedDate);
  const selectedHijri = getHijriDateInfo(selectedDate, hijriOffset);
  const selectedGregorianBn = getGregorianDateFullBn(selectedDate);
  const selectedStatus = getDayOperationalStatus(selectedDate, policy, calendarEvents);
  const selectedDayEvents = useMemo(
    () =>
      filteredCalendarEvents.filter(
        (ev) => ev.startDate <= selectedDate && ev.endDate >= selectedDate
      ),
    [filteredCalendarEvents, selectedDate]
  );

  // Monthly grid computation
  const monthCells = useMemo(() => {
    const firstDayOfWeek = new Date(selectedYear, selectedMonth, 1).getDay(); // 0=Sun..6=Sat
    const daysInMonth = new Date(selectedYear, selectedMonth + 1, 0).getDate();
    const cells: Array<{
      dateStr: string | null;
      day: number | null;
    }> = [];

    for (let i = 0; i < firstDayOfWeek; i++) {
      cells.push({ dateStr: null, day: null });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({
        dateStr: formatIsoDate(selectedYear, selectedMonth, d),
        day: d,
      });
    }
    while (cells.length % 7 !== 0) {
      cells.push({ dateStr: null, day: null });
    }
    return cells;
  }, [selectedYear, selectedMonth]);

  // Year stats for selectedYear
  const yearEvents = useMemo(() => {
    const yStr = String(selectedYear);
    return filteredCalendarEvents.filter(
      (ev) => ev.startDate.startsWith(yStr) || ev.endDate.startsWith(yStr)
    );
  }, [filteredCalendarEvents, selectedYear]);

  const annualStats = useMemo(() => {
    let holidayDays = 0;
    let examCount = 0;
    let academicCount = 0;
    let eventCount = 0;
    let meetingCount = 0;
    let personalCount = 0;
    const holidayDatesSet = new Set<string>();

    yearEvents.forEach((ev) => {
      if (isPersonalCalendarEvent(ev)) {
        personalCount++;
      } else if (ev.category === 'Holiday') {
        enumerateDateRange(ev.startDate, ev.endDate).forEach((d) => {
          if (d.startsWith(String(selectedYear))) {
            holidayDatesSet.add(d);
          }
        });
      } else if (ev.category === 'Exam') {
        examCount++;
      } else if (ev.category === 'Academic') {
        academicCount++;
      } else if (ev.category === 'Event') {
        eventCount++;
      } else if (ev.category === 'Meeting') {
        meetingCount++;
      }
    });
    holidayDays = holidayDatesSet.size;

    return {
      totalEntries: yearEvents.length,
      holidayDays,
      examCount,
      academicCount,
      eventCount,
      meetingCount,
      personalCount,
    };
  }, [yearEvents, selectedYear]);

  const filteredListEvents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return yearEvents.filter((ev) => {
      if (listCategoryFilter !== 'ALL' && ev.category !== listCategoryFilter) return false;
      if (listMonthFilter !== 'ALL') {
        const monthPrefix = `${selectedYear}-${listMonthFilter.padStart(2, '0')}`;
        if (!ev.startDate.startsWith(monthPrefix) && !ev.endDate.startsWith(monthPrefix)) {
          return false;
        }
      }
      if (q) {
        const masked = isCalendarEventBusyMaskedForUser(ev, currentUser.id);
        const safeTitle = getCalendarEventDisplayTitle(ev, currentUser.id).toLowerCase();
        if (masked) {
          return (
            safeTitle.includes(q) ||
            Boolean(ev.ownerDepartment && ev.ownerDepartment.toLowerCase().includes(q))
          );
        }
        return (
          safeTitle.includes(q) ||
          (ev.description && ev.description.toLowerCase().includes(q)) ||
          (ev.location && ev.location.toLowerCase().includes(q)) ||
          (ev.department && ev.department.toLowerCase().includes(q)) ||
          (ev.ownerEmployeeName && ev.ownerEmployeeName.toLowerCase().includes(q))
        );
      }
      return true;
    });
  }, [yearEvents, listCategoryFilter, listMonthFilter, selectedYear, searchQuery, currentUser.id]);

  // Handlers
  const goPrevMonth = () => {
    if (selectedMonth === 0) {
      setSelectedMonth(11);
      setSelectedYear((y) => y - 1);
    } else {
      setSelectedMonth((m) => m - 1);
    }
  };

  const goNextMonth = () => {
    if (selectedMonth === 11) {
      setSelectedMonth(0);
      setSelectedYear((y) => y + 1);
    } else {
      setSelectedMonth((m) => m + 1);
    }
  };

  const openAddModal = (presetDate?: string, presetCategory?: CalendarEventCategory) => {
    const target = presetDate || selectedDate || todayStr;
    const defaultCategory: CalendarEventCategory = presetCategory
      ? presetCategory
      : isAdmin
      ? 'Holiday'
      : isLeader
      ? 'Meeting'
      : 'Personal';
    setEditingEventId(null);
    setEvTitle('');
    setEvCategory(defaultCategory);
    setEvVisibility('private');
    setEvIsBusy(true);
    setEvStartDate(target);
    setEvEndDate(target);
    setEvBatchRows([{ title: '', startDate: target, endDate: target }]);
    setEvTimeLabel('');
    setEvLocation(defaultCategory === 'Meeting' ? 'ইনস্টিটিউট কনফারেন্স রুম' : '');
    setEvDescription('');
    setEvDepartment(!isAdmin ? currentUser.department || 'সকল বিভাগ' : 'সকল বিভাগ');
    setEvStartTime('10:00');
    setEvEndTime('11:30');
    setEvChairperson(currentUser.nameBn || currentUser.name);
    setEvSecretary('');
    setEvAgendaText('');
    setEvInvitedIds([]);
    setEvParticipantSearch('');
    setShowEventModal(true);
  };

  const openEditModal = (ev: CalendarEvent) => {
    const linkedMtg = ev.linkedMeetingId ? meetingsById.get(ev.linkedMeetingId) : undefined;
    setEditingEventId(ev.id);
    setEvTitle(ev.title);
    setEvCategory(ev.category);
    setEvVisibility(
      ev.visibility === 'shared_busy' ||
        ev.visibility === 'shared_details' ||
        ev.visibility === 'private'
        ? ev.visibility
        : 'private'
    );
    setEvIsBusy(typeof ev.isBusy === 'boolean' ? ev.isBusy : true);
    setEvStartDate(ev.startDate);
    setEvEndDate(ev.endDate);
    setEvTimeLabel(ev.timeLabel || '');
    setEvLocation(linkedMtg?.venue || ev.location || '');
    setEvDescription(ev.description || '');
    setEvDepartment(linkedMtg?.department || ev.department || 'সকল বিভাগ');
    setEvStartTime(linkedMtg?.startTime || '10:00');
    setEvEndTime(linkedMtg?.endTime || '11:30');
    setEvChairperson(linkedMtg?.chairperson || currentUser.nameBn || currentUser.name);
    setEvSecretary(linkedMtg?.secretary || '');
    setEvAgendaText(linkedMtg?.agenda ? linkedMtg.agenda.join('\n') : '');
    setEvInvitedIds(linkedMtg?.invitedEmployeeIds || []);
    setEvParticipantSearch('');
    setShowEventModal(true);
  };

  const toggleInvitedEmployee = (empId: string) => {
    setEvInvitedIds((prev) =>
      prev.includes(empId) ? prev.filter((id) => id !== empId) : [...prev, empId]
    );
  };

  const selectDepartmentEmployees = () => {
    const targetEmps =
      evDepartment === 'সকল বিভাগ'
        ? employees
        : employees.filter((e) => e.department === evDepartment);
    const ids = targetEmps.map((e) => e.id);
    setEvInvitedIds((prev) => Array.from(new Set([...prev, ...ids])));
  };

  const handleSaveEvent = (e: React.FormEvent) => {
    e.preventDefault();
    const normalizedEnd = evEndDate && evEndDate >= evStartDate ? evEndDate : evStartDate;

    if (evCategory === 'Meeting') {
      if (!evTitle.trim() || !evStartDate) return;
      const agendaArr = evAgendaText
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
      const participantNames = evInvitedIds.map((empId) => {
        const emp = employees.find((x) => x.id === empId);
        return emp ? emp.nameBn || emp.name : empId;
      });
      const resolvedVenue = evLocation.trim() || 'ইনস্টিটিউট কনফারেন্স রুম';
      const resolvedDept = evDepartment.trim() || 'সকল বিভাগ';
      const combinedTime =
        evStartTime && evEndTime ? `${evStartTime} - ${evEndTime}` : evStartTime || undefined;

      if (editingEventId) {
        const existingEv = calendarEvents.find((item) => item.id === editingEventId);
        updateCalendarEvent(editingEventId, {
          title: evTitle.trim(),
          category: 'Meeting',
          startDate: evStartDate,
          endDate: evStartDate,
          timeLabel: combinedTime,
          location: resolvedVenue,
          department: resolvedDept,
          description: evDescription.trim() || undefined,
        });
        if (existingEv?.linkedMeetingId) {
          updateMeeting(existingEv.linkedMeetingId, {
            title: evTitle.trim(),
            date: evStartDate,
            startTime: evStartTime,
            endTime: evEndTime,
            venue: resolvedVenue,
            chairperson: evChairperson.trim() || currentUser.nameBn || currentUser.name,
            secretary: evSecretary.trim(),
            department: resolvedDept,
            agenda: agendaArr,
            participants: participantNames,
            invitedEmployeeIds: evInvitedIds,
          });
        }
      } else {
        scheduleMeetingFromCalendar({
          title: evTitle.trim(),
          department: resolvedDept,
          date: evStartDate,
          startTime: evStartTime,
          endTime: evEndTime,
          venue: resolvedVenue,
          chairperson: evChairperson.trim() || currentUser.nameBn || currentUser.name,
          secretary: evSecretary.trim(),
          agenda: agendaArr,
          participants: participantNames,
          invitedEmployeeIds: evInvitedIds,
          description: evDescription.trim() || undefined,
        });
      }
      setShowEventModal(false);
      return;
    }

    if (evCategory === 'Personal') {
      if (!evTitle.trim() || !evStartDate) return;
      const personalPayload = {
        title: evTitle.trim(),
        category: 'Personal' as CalendarEventCategory,
        eventScope: 'personal' as const,
        visibility: evVisibility,
        isPublicCalendar: evVisibility !== 'private',
        isBusy: evVisibility === 'shared_busy' ? true : evIsBusy,
        ownerEmployeeId: currentUser.id,
        ownerEmployeeName: currentUser.nameBn || currentUser.name,
        ownerDepartment: currentUser.department,
        startDate: evStartDate,
        endDate: normalizedEnd,
        timeLabel: evTimeLabel.trim() || undefined,
        location: evLocation.trim() || undefined,
        description: evDescription.trim() || undefined,
      };
      if (editingEventId) {
        updateCalendarEvent(editingEventId, personalPayload);
      } else {
        createCalendarEvent(personalPayload);
      }
      setShowEventModal(false);
      return;
    }

    if (editingEventId) {
      if (!evTitle.trim() || !evStartDate) return;
      updateCalendarEvent(editingEventId, {
        title: evTitle.trim(),
        category: evCategory,
        eventScope: 'institutional',
        visibility: 'public_institutional',
        isPublicCalendar: true,
        startDate: evStartDate,
        endDate: normalizedEnd,
        timeLabel: evTimeLabel.trim() || undefined,
        location: evLocation.trim() || undefined,
        description: evDescription.trim() || undefined,
      });
    } else {
      const validRows = evBatchRows.filter((r) => r.title.trim().length > 0 && r.startDate);
      if (validRows.length === 0) return;

      const batchPayload = validRows.map((r) => ({
        title: r.title.trim(),
        category: evCategory,
        eventScope: 'institutional' as const,
        visibility: 'public_institutional' as const,
        isPublicCalendar: true,
        startDate: r.startDate,
        endDate: r.endDate && r.endDate >= r.startDate ? r.endDate : r.startDate,
        timeLabel: evTimeLabel.trim() || undefined,
        location: evLocation.trim() || undefined,
        description: evDescription.trim() || undefined,
      }));

      if (batchPayload.length === 1) {
        createCalendarEvent(batchPayload[0]);
      } else {
        createCalendarEventsBatch(batchPayload);
      }
    }
    setShowEventModal(false);
  };

  const handleOpenMeetingMinutes = (ev: CalendarEvent) => {
    if (ev.linkedMeetingId) {
      setFocusedMeetingId(ev.linkedMeetingId);
    }
    setActiveNav('meetings');
  };

  const handleSaveLeavePolicy = (applyMode: 'non_custom' | 'all') => {
    updateInstitutionalLeavePolicy(
      {
        year: policyInspectYear,
        academicYearLabel: lpYearLabel.trim() || `${toBnDigits(policyInspectYear)} শিক্ষাবর্ষ`,
        casualLeaveEnabled: lpClEnabled,
        casualLeaveDefault: Math.max(0, Number(lpClDays) || 0),
        sickLeaveEnabled: lpSlEnabled,
        sickLeaveDefault: Math.max(0, Number(lpSlDays) || 0),
        earnedLeaveEnabled: lpElEnabled,
        earnedLeaveDefault: Math.max(0, Number(lpElDays) || 0),
        dutyLeaveEnabled: lpDlEnabled,
        hijriOffsetDays: lpHijriOffset,
      },
      applyMode,
      policyInspectYear
    );
    setLpSavedBanner(
      applyMode === 'all'
        ? `${toBnDigits(policyInspectYear)} সালের ছুটির নীতিমালা সংরক্ষিত হয়েছে এবং উক্ত বছরের সকল শিক্ষক ও স্টাফের কোটায় প্রয়োগ করা হয়েছে।`
        : `${toBnDigits(policyInspectYear)} সালের ছুটির নীতিমালা সংরক্ষিত হয়েছে (ব্যক্তিগত সমন্বয়কৃত কোটাসমূহ অপরিবর্তিত রাখা হয়েছে)।`
    );
    setTimeout(() => setLpSavedBanner(null), 5000);
  };

  const handleConfirmActivateNewYear = () => {
    const prevYr = institutionalLeavePolicy.year;
    activateNewLeaveYear({
      newYear: policyInspectYear,
      academicYearLabel: lpYearLabel.trim() || `${toBnDigits(policyInspectYear)} শিক্ষাবর্ষ`,
      casualLeaveEnabled: lpClEnabled,
      casualLeaveDefault: Math.max(0, Number(lpClDays) || 0),
      sickLeaveEnabled: lpSlEnabled,
      sickLeaveDefault: Math.max(0, Number(lpSlDays) || 0),
      earnedLeaveEnabled: lpElEnabled,
      earnedLeaveDefault: Math.max(0, Number(lpElDays) || 0),
      dutyLeaveEnabled: lpDlEnabled,
      hijriOffsetDays: lpHijriOffset,
    });
    setShowActivateYearConfirm(false);
    setLpSavedBanner(
      `${toBnDigits(prevYr)} সালের ব্যবহৃত ছুটির হিসাব আলাদা আর্কাইভে সংরক্ষিত রেখে ${toBnDigits(policyInspectYear)} সালের নতুন কোটা সবার প্রোফাইলে চালু করা হয়েছে।`
    );
    setTimeout(() => setLpSavedBanner(null), 7000);
  };

  const openEmpQuotaModal = (emp: Employee) => {
    const bal = getEmployeeLeaveBalance(emp.id, policyInspectYear);
    setEditingQuotaEmp(emp);
    setQuotaCl(bal.casualLeaveTotal);
    setQuotaSl(bal.sickLeaveTotal);
    setQuotaEl(bal.earnedLeaveTotal);
  };

  const handleSaveEmpQuota = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingQuotaEmp) return;
    updateEmployeeLeaveQuota(
      editingQuotaEmp.id,
      {
        casualLeaveTotal: Math.max(0, Number(quotaCl) || 0),
        sickLeaveTotal: Math.max(0, Number(quotaSl) || 0),
        earnedLeaveTotal: Math.max(0, Number(quotaEl) || 0),
        isCustomQuota: true,
      },
      policyInspectYear
    );
    setEditingQuotaEmp(null);
  };

  const handleExportLeaveSummaryExcel = () => {
    const rows = filteredEmployees.map((emp) => {
      const bal = getEmployeeLeaveBalance(emp.id, policyInspectYear);
      return {
        employeeId: emp.id,
        name: emp.nameBn || emp.name,
        department: emp.department,
        designation: emp.designationBn || emp.designation,
        year: policyInspectYear,
        isCustomQuota: Boolean(bal.isCustomQuota),
        casualLeaveTotal: bal.casualLeaveTotal,
        casualLeaveUsed: bal.casualLeaveUsed,
        sickLeaveTotal: bal.sickLeaveTotal,
        sickLeaveUsed: bal.sickLeaveUsed,
        earnedLeaveTotal: bal.earnedLeaveTotal,
        earnedLeaveUsed: bal.earnedLeaveUsed,
        dutyLeaveUsed: bal.dutyLeaveUsed,
      };
    });
    exportEmployeeLeaveSummaryToExcel(rows, policyInspectYear);
  };

  const handleExportExcel = () => {
    const rows = yearEvents.map((ev, idx) => {
      const bnStart = getBengaliDateInfo(ev.startDate).formattedFull;
      const hjStart = getHijriDateInfo(ev.startDate, hijriOffset).formattedFull;
      const masked = isCalendarEventBusyMaskedForUser(ev, currentUser.id);
      return {
        'ক্রম': idx + 1,
        'শুরুর তারিখ': ev.startDate,
        'শেষ তারিখ': ev.endDate,
        'বাংলা তারিখ': bnStart,
        'হিজরি তারিখ': hjStart,
        'ধরন / ক্যাটাগরি': getCategoryLabelBn(ev.category),
        'ডিপার্টমেন্ট': masked ? ev.ownerDepartment || '' : ev.department || '',
        'শিরোনাম': getCalendarEventDisplayTitle(ev, currentUser.id),
        'সময়': ev.timeLabel || '',
        'স্থান': masked ? '' : ev.location || '',
        'বিস্তারিত': masked ? '' : ev.description || '',
      };
    });
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, `Calendar_${selectedYear}`);
    XLSX.writeFile(wb, `ASDRI_Annual_Calendar_${selectedYear}.xlsx`);
  };

  const filteredEmployees = employees.filter((e) => {
    const q = empSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      e.id.toLowerCase().includes(q) ||
      e.name.toLowerCase().includes(q) ||
      (e.nameBn && e.nameBn.toLowerCase().includes(q)) ||
      e.department.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-4 font-serif">
      {/* Header & Today Tri-Date Banner */}
      <div className="bg-white rounded-xl border border-slate-200 px-4 sm:px-5 py-3.5 shadow-2xs space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <CalendarDays className="w-5 h-5 text-emerald-900 shrink-0" />
            <h1 className="text-lg sm:text-xl font-bold text-slate-900">
              বার্ষিক ক্যালেন্ডার ({toBnDigits(selectedYear)})
            </h1>
            <span className="hidden sm:inline-block text-xs text-slate-400">·</span>
            <span className="hidden sm:inline-block text-xs font-semibold text-emerald-800">
              {institutionalLeavePolicy.academicYearLabel}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedYear}
              onChange={(e) => setSelectedYear(Number(e.target.value))}
              className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-slate-50 text-xs font-bold font-mono text-slate-900"
            >
              {[2025, 2026, 2027, 2028].map((yr) => (
                <option key={yr} value={yr}>
                  {toBnDigits(yr)} ({yr})
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={handleExportExcel}
              className="px-3 py-1.5 text-xs font-semibold text-emerald-900 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Excel</span>
            </button>

            <button
              type="button"
              onClick={() => window.print()}
              className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>প্রিন্ট</span>
            </button>

            <button
              type="button"
              onClick={() => openAddModal(selectedDate, 'Personal')}
              className="px-3.5 py-1.5 text-xs font-semibold text-teal-950 bg-teal-50 hover:bg-teal-100 border border-teal-300 rounded-lg transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap"
            >
              <PlusCircle className="w-3.5 h-3.5 text-teal-700" />
              <span>+ ব্যক্তিগত ইভেন্ট</span>
            </button>

            {canScheduleMeeting && (
              <button
                type="button"
                onClick={() => openAddModal(selectedDate, isAdmin ? 'Holiday' : 'Meeting')}
                className="px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-900 hover:bg-emerald-800 rounded-lg transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap"
              >
                <PlusCircle className="w-3.5 h-3.5 text-amber-300" />
                <span>{isAdmin ? 'প্রাতিষ্ঠানিক যোগ' : 'নতুন মিটিং'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Today's Tri-Date Highlight Strip */}
        <div className="pt-2.5 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-slate-700">
            <span className="font-bold text-emerald-900">আজ:</span>
            <span className="font-semibold text-slate-900">{todayGregorianBn}</span>
            <span aria-hidden="true" className="text-slate-300">·</span>
            <span className="font-semibold text-amber-900">{todayBn.formattedFull}</span>
            <span aria-hidden="true" className="text-slate-300">·</span>
            <span className="font-semibold text-sky-900">{todayHijri.formattedFull}</span>
          </div>

          <span
            className={`px-2 py-0.5 rounded border text-[11px] font-semibold w-fit ${
              todayStatus.isAnyHoliday
                ? 'bg-rose-50 text-rose-800 border-rose-200'
                : 'bg-emerald-50 text-emerald-900 border-emerald-200'
            }`}
          >
            {todayStatus.isAnyHoliday
              ? `আজ ছুটি: ${todayStatus.holidayTitle || 'ছুটির দিন'}`
              : todayStatus.isSpecialWorkingDay
              ? 'বিশেষ কর্মদিবস'
              : 'নিয়মিত কর্মদিবস'}
          </span>
        </div>
      </div>

      {/* Navigation Tabs & Institutional Leave Quick Strip */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-xl w-full sm:w-fit overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => setActiveTab('month')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === 'month' ? 'bg-white text-emerald-950 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            মাসিক
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('year')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === 'year' ? 'bg-white text-emerald-950 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            বার্ষিক ১২ মাস
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('list')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === 'list' ? 'bg-white text-emerald-950 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            তালিকা ({toBnDigits(yearEvents.length)})
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={() => setActiveTab('leave-policy')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                activeTab === 'leave-policy'
                  ? 'bg-emerald-900 text-white shadow-2xs'
                  : 'text-emerald-900 hover:bg-white/70'
              }`}
            >
              <Sliders className="w-3.5 h-3.5" />
              <span>ছুটির কোটা</span>
            </button>
          )}
        </div>

        {/* Institutional Leave Quota Strip */}
        <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-600 bg-white px-3.5 py-1.5 rounded-xl border border-slate-200">
          <span className="font-bold text-slate-800">বার্ষিক ছুটি:</span>
          <span>
            CL:{' '}
            <strong className="font-mono tabular-nums text-slate-900">
              {institutionalLeavePolicy.casualLeaveEnabled
                ? toBnDigits(institutionalLeavePolicy.casualLeaveDefault)
                : 'বন্ধ'}
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            SL:{' '}
            <strong className="font-mono tabular-nums text-slate-900">
              {institutionalLeavePolicy.sickLeaveEnabled
                ? toBnDigits(institutionalLeavePolicy.sickLeaveDefault)
                : 'বন্ধ'}
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            EL:{' '}
            <strong
              className={`font-mono tabular-nums ${
                institutionalLeavePolicy.earnedLeaveEnabled ? 'text-emerald-800' : 'text-rose-700'
              }`}
            >
              {institutionalLeavePolicy.earnedLeaveEnabled
                ? toBnDigits(institutionalLeavePolicy.earnedLeaveDefault)
                : 'বন্ধ'}
            </strong>
          </span>
        </div>
      </div>

      {/* Google Calendar-style Layer Filter Bar */}
      {activeTab !== 'leave-policy' && (
        <div className="bg-white rounded-xl border border-slate-200 px-3.5 py-2.5 shadow-2xs flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-bold text-slate-700">ক্যালেন্ডার লেয়ার:</span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowInstitutionalLayer((v) => !v)}
              className={`px-2.5 py-1 rounded-lg border font-semibold cursor-pointer inline-flex items-center gap-1.5 transition-colors ${
                showInstitutionalLayer
                  ? 'bg-emerald-900 text-white border-emerald-900'
                  : 'bg-slate-50 text-slate-600 border-slate-200'
              }`}
            >
              <Check className={`w-3.5 h-3.5 ${showInstitutionalLayer ? 'opacity-100' : 'opacity-30'}`} />
              <span>প্রাতিষ্ঠানিক ({toBnDigits(layerCounts.institutional)})</span>
            </button>

            <button
              type="button"
              onClick={() => setShowMyPersonalLayer((v) => !v)}
              className={`px-2.5 py-1 rounded-lg border font-semibold cursor-pointer inline-flex items-center gap-1.5 transition-colors ${
                showMyPersonalLayer
                  ? 'bg-teal-800 text-white border-teal-800'
                  : 'bg-slate-50 text-slate-600 border-slate-200'
              }`}
            >
              <Check className={`w-3.5 h-3.5 ${showMyPersonalLayer ? 'opacity-100' : 'opacity-30'}`} />
              <span>আমার ব্যক্তিগত ({toBnDigits(layerCounts.myPersonal)})</span>
            </button>

            <button
              type="button"
              onClick={() => setShowSharedBusyLayer((v) => !v)}
              className={`px-2.5 py-1 rounded-lg border font-semibold cursor-pointer inline-flex items-center gap-1.5 transition-colors ${
                showSharedBusyLayer
                  ? 'bg-slate-800 text-white border-slate-800'
                  : 'bg-slate-50 text-slate-600 border-slate-200'
              }`}
            >
              <Check className={`w-3.5 h-3.5 ${showSharedBusyLayer ? 'opacity-100' : 'opacity-30'}`} />
              <span>সহকর্মীদের শেয়ার্ড / ব্যস্ত ({toBnDigits(layerCounts.sharedBusy)})</span>
            </button>
          </div>
        </div>
      )}

      {/* TAB 1: MONTHLY GRID VIEW */}
      {activeTab === 'month' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-start">
          {/* Left 8 cols: Monthly Grid */}
          <div className="lg:col-span-8 bg-white rounded-xl border border-slate-200 shadow-2xs overflow-hidden">
            {/* Month Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-4 py-3 border-b border-slate-200 bg-slate-50/70">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={goPrevMonth}
                  className="p-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <h2 className="text-sm sm:text-base font-bold text-slate-900 min-w-[125px] sm:min-w-[145px] text-center">
                  {GREGORIAN_MONTHS_BN[selectedMonth]} {toBnDigits(selectedYear)}
                </h2>
                <button
                  type="button"
                  onClick={goNextMonth}
                  className="p-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              <div className="flex items-center gap-2">
                <select
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(Number(e.target.value))}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-800"
                >
                  {GREGORIAN_MONTHS_BN.map((mName, idx) => (
                    <option key={mName} value={idx}>
                      {mName}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedYear(todayYear);
                    setSelectedMonth(todayMonth - 1);
                    setSelectedDate(todayStr);
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  আজ
                </button>
              </div>
            </div>

            {/* Weekday Header Row */}
            <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50 text-center text-[11px] sm:text-xs font-bold text-slate-700">
              {WEEKDAYS_SHORT_BN.map((wd, idx) => {
                const engDays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
                const isWeeklyOff = policy.weeklyHolidays.includes(engDays[idx]);
                return (
                  <div
                    key={wd}
                    className={`py-2 border-r last:border-r-0 border-slate-200 ${
                      isWeeklyOff ? 'text-rose-700 bg-rose-50/40' : ''
                    }`}
                  >
                    {wd}
                  </div>
                );
              })}
            </div>

            {/* Day Grid */}
            <div className="grid grid-cols-7">
              {monthCells.map((cell, index) => {
                if (!cell.dateStr || !cell.day) {
                  return (
                    <div
                      key={`empty-${index}`}
                      className="min-h-[58px] sm:min-h-[100px] border-r border-b border-slate-100 bg-slate-50/40"
                    />
                  );
                }

                const dStr = cell.dateStr;
                const bn = getBengaliDateInfo(dStr);
                const hj = getHijriDateInfo(dStr, hijriOffset);
                const opStatus = getDayOperationalStatus(dStr, policy, calendarEvents);
                const cellEvents = getLayerEventsForDate(dStr);
                const colleagueBusyCount = cellEvents.filter(
                  (ev) =>
                    isPersonalCalendarEvent(ev) &&
                    !isCalendarEventOwnedByUser(ev, currentUser.id) &&
                    ev.isBusy !== false
                ).length;
                const isToday = dStr === todayStr;
                const isSelected = dStr === selectedDate;

                return (
                  <button
                    key={dStr}
                    type="button"
                    onClick={() => setSelectedDate(dStr)}
                    className={`min-h-[58px] sm:min-h-[100px] p-1 sm:p-2 border-r border-b border-slate-200/80 text-left flex flex-col justify-between transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-emerald-50/90 ring-2 ring-inset ring-emerald-700'
                        : opStatus.isAnyHoliday
                        ? 'bg-rose-50/45 hover:bg-rose-50'
                        : 'bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-0.5 sm:gap-1 w-full">
                      <span
                        className={`text-xs sm:text-sm font-bold font-mono tabular-nums leading-none px-1 sm:px-1.5 py-0.5 rounded ${
                          isToday
                            ? 'bg-emerald-900 text-white'
                            : opStatus.isAnyHoliday
                            ? 'text-rose-700'
                            : 'text-slate-900'
                        }`}
                      >
                        {toBnDigits(cell.day)}
                      </span>
                      <span className="hidden sm:inline text-[9px] text-amber-800 font-medium leading-tight text-right">
                        {bn.formattedShort}
                      </span>
                      <span className="sm:hidden text-[9px] text-amber-800 font-medium leading-none tabular-nums">
                        {toBnDigits(bn.day)}
                      </span>
                    </div>

                    {/* Desktop Event Chips */}
                    <div className="hidden sm:block space-y-0.5 my-1 w-full overflow-hidden">
                      {cellEvents.slice(0, 2).map((ev) => {
                        const isMasked = isCalendarEventBusyMaskedForUser(ev, currentUser.id);
                        const chipStyle = isMasked
                          ? 'bg-slate-100 text-slate-800 border-slate-300'
                          : getCategoryBadgeStyle(ev.category);
                        return (
                          <div
                            key={ev.id}
                            className={`px-1 py-0.5 rounded border text-[9px] font-semibold truncate ${chipStyle}`}
                          >
                            {getCalendarEventDisplayTitle(ev, currentUser.id)}
                          </div>
                        );
                      })}
                      {cellEvents.length > 2 && (
                        <div className="text-[9px] font-semibold text-emerald-800 px-0.5">
                          +{toBnDigits(cellEvents.length - 2)} আরও
                        </div>
                      )}
                      {colleagueBusyCount > 0 && cellEvents.length <= 2 && (
                        <div className="text-[8px] font-bold text-slate-600 px-0.5 truncate">
                          ব্যস্ত: {toBnDigits(colleagueBusyCount)} জন
                        </div>
                      )}
                    </div>

                    {/* Mobile Compact Event Dots */}
                    {cellEvents.length > 0 && (
                      <div className="flex sm:hidden flex-wrap items-center gap-0.5 my-0.5">
                        {cellEvents.slice(0, 3).map((ev) => (
                          <span
                            key={ev.id}
                            className={`w-1.5 h-1.5 rounded-full ${
                              isCalendarEventBusyMaskedForUser(ev, currentUser.id)
                                ? 'bg-slate-500'
                                : ev.category === 'Personal'
                                ? 'bg-teal-600'
                                : ev.category === 'Holiday'
                                ? 'bg-rose-500'
                                : ev.category === 'Exam'
                                ? 'bg-amber-500'
                                : ev.category === 'Meeting'
                                ? 'bg-purple-600'
                                : ev.category === 'Event'
                                ? 'bg-sky-500'
                                : ev.category === 'Special_Working_Day'
                                ? 'bg-indigo-500'
                                : 'bg-emerald-600'
                            }`}
                          />
                        ))}
                        {cellEvents.length > 3 && (
                          <span className="text-[8px] font-bold text-emerald-800 leading-none">
                            +{toBnDigits(cellEvents.length - 3)}
                          </span>
                        )}
                      </div>
                    )}

                    <div className="hidden sm:block text-[9px] text-sky-800 truncate w-full text-right leading-tight">
                      {hj.formattedCompact}
                    </div>
                    <div className="sm:hidden text-[8px] text-sky-800 w-full text-right leading-none tabular-nums">
                      {toBnDigits(hj.day)}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Category Legend */}
            <div className="px-3 sm:px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600">
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-xs bg-rose-200 border border-rose-400" /> ছুটি
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-xs bg-emerald-200 border border-emerald-400" /> একাডেমিক
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-xs bg-amber-200 border border-amber-400" /> পরীক্ষা
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-xs bg-sky-200 border border-sky-400" /> ইভেন্ট
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-xs bg-indigo-200 border border-indigo-400" /> বিশেষ কর্মদিবস
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-xs bg-purple-200 border border-purple-400" /> মিটিং
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-xs bg-teal-200 border border-teal-500" /> ব্যক্তিগত
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-xs bg-slate-200 border border-slate-400" /> সহকর্মী ব্যস্ত (Busy)
              </span>
            </div>
          </div>

          {/* Right 4 cols: Selected Date Inspector */}
          <div className="lg:col-span-4 bg-white rounded-xl border border-slate-200 shadow-2xs p-4 space-y-3.5">
            <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-slate-100">
              <div>
                <h3 className="text-base font-bold text-slate-900">{selectedGregorianBn}</h3>
                <div className="text-xs text-slate-600 mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                  <span className="text-amber-900 font-medium">{selectedBn.formattedFull}</span>
                  <span className="text-slate-300">·</span>
                  <span className="text-sky-900 font-medium">{selectedHijri.formattedFull}</span>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => openAddModal(selectedDate, 'Personal')}
                  className="px-2.5 py-1.5 rounded-lg bg-teal-50 hover:bg-teal-100 text-teal-950 border border-teal-300 text-xs font-semibold cursor-pointer flex items-center gap-1"
                >
                  <PlusCircle className="w-3.5 h-3.5 text-teal-700" />
                  <span>ব্যক্তিগত</span>
                </button>
                {canScheduleMeeting && (
                  <button
                    type="button"
                    onClick={() => openAddModal(selectedDate, isAdmin ? 'Holiday' : 'Meeting')}
                    className="px-2.5 py-1.5 rounded-lg bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-semibold cursor-pointer flex items-center gap-1"
                  >
                    <PlusCircle className="w-3.5 h-3.5 text-amber-300" />
                    <span>যোগ</span>
                  </button>
                )}
              </div>
            </div>

            <div
              className={`px-3 py-2 rounded-lg border text-xs font-semibold ${
                selectedStatus.isAnyHoliday
                  ? 'bg-rose-50 border-rose-200 text-rose-900'
                  : selectedStatus.isSpecialWorkingDay
                  ? 'bg-indigo-50 border-indigo-200 text-indigo-900'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-900'
              }`}
            >
              {selectedStatus.isAnyHoliday
                ? `ছুটি: ${selectedStatus.holidayTitle || 'প্রতিষ্ঠান ছুটি'}`
                : selectedStatus.isSpecialWorkingDay
                ? 'বিশেষ কর্মদিবস'
                : 'নিয়মিত কর্মদিবস'}
            </div>

            <div className="space-y-2">
              <div className="text-xs font-bold text-slate-800">
                কার্যক্রম ও ব্যক্তিগত সময়সূচি ({toBnDigits(selectedDayEvents.length)})
              </div>

              {selectedDayEvents.length === 0 ? (
                <div className="p-4 rounded-lg border border-dashed border-slate-200 bg-slate-50 text-center text-xs text-slate-500 space-y-1.5">
                  <p>কোনো কার্যক্রম বা ব্যক্তিগত সময়সূচি নেই।</p>
                  <button
                    type="button"
                    onClick={() => openAddModal(selectedDate, 'Personal')}
                    className="text-teal-800 font-semibold hover:underline cursor-pointer block mx-auto"
                  >
                    + ব্যক্তিগত ইভেন্ট যুক্ত করুন
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  {selectedDayEvents.map((ev) => {
                    const linkedMtg = ev.linkedMeetingId
                      ? meetingsById.get(ev.linkedMeetingId)
                      : undefined;
                    const isPersonal = isPersonalCalendarEvent(ev);
                    const isOwnPersonal = isCalendarEventOwnedByUser(ev, currentUser.id);
                    const isMaskedBusy = isCalendarEventBusyMaskedForUser(ev, currentUser.id);
                    const canModifyEv = isPersonal
                      ? isOwnPersonal
                      : isAdmin || (ev.category === 'Meeting' && isLeader);
                    const hasMinutesAdded = linkedMtg?.meetingStatus === 'Minutes_Added';
                    const displayTitle = getCalendarEventDisplayTitle(ev, currentUser.id);

                    return (
                      <div
                        key={ev.id}
                        className={`p-3 rounded-lg border space-y-1.5 text-xs ${
                          isMaskedBusy
                            ? 'border-slate-300 bg-slate-100/80'
                            : isPersonal
                            ? 'border-teal-200 bg-teal-50/40'
                            : 'border-slate-200 bg-slate-50/70'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                            <span
                              className={`px-2 py-0.5 rounded border font-bold ${
                                isMaskedBusy
                                  ? 'bg-slate-200 text-slate-800 border-slate-300'
                                  : getCategoryBadgeStyle(ev.category)
                              }`}
                            >
                              {isMaskedBusy ? 'ব্যস্ত (Busy)' : getCategoryLabelBn(ev.category)}
                            </span>

                            {isPersonal && isOwnPersonal && ev.visibility && (
                              <span className="px-1.5 py-0.5 rounded border border-teal-300 bg-white text-teal-900 font-bold">
                                {getCalendarEventVisibilityLabelBn(ev.visibility)}
                              </span>
                            )}

                            {isPersonal && !isOwnPersonal && ev.ownerEmployeeName && (
                              <span className="px-1.5 py-0.5 rounded border border-slate-300 bg-white text-slate-700 font-semibold">
                                {ev.ownerEmployeeName}
                                {ev.ownerDepartment ? ` (${ev.ownerDepartment})` : ''}
                              </span>
                            )}

                            {!isPersonal && (ev.department || linkedMtg?.department) && (
                              <span className="font-semibold text-slate-600">
                                · {linkedMtg?.department || ev.department}
                              </span>
                            )}
                          </div>
                          {canModifyEv && (
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => openEditModal(ev)}
                                title="সম্পাদনা"
                                className="p-1 rounded bg-white border border-slate-200 text-amber-700 hover:bg-amber-50 cursor-pointer"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteEv(ev)}
                                title="মুছুন"
                                className="p-1 rounded bg-white border border-slate-200 text-rose-700 hover:bg-rose-50 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </div>

                        <div className="font-bold text-slate-900 text-sm">{displayTitle}</div>

                        {ev.startDate !== ev.endDate && (
                          <div className="text-[11px] font-mono text-slate-600 flex items-center gap-1.5">
                            <span>
                              {ev.startDate} → {ev.endDate}
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 text-[10px] font-bold">
                              {toBnDigits(enumerateDateRange(ev.startDate, ev.endDate).length)} দিন
                            </span>
                          </div>
                        )}

                        {(ev.timeLabel || (!isMaskedBusy && ev.location)) && (
                          <div className="flex flex-wrap gap-2.5 text-[11px] text-slate-600">
                            {ev.timeLabel && (
                              <span className="inline-flex items-center gap-1">
                                <Clock className="w-3 h-3 text-slate-400" /> {ev.timeLabel}
                              </span>
                            )}
                            {!isMaskedBusy && ev.location && (
                              <span className="inline-flex items-center gap-1">
                                <MapPin className="w-3 h-3 text-slate-400" /> {ev.location}
                              </span>
                            )}
                          </div>
                        )}

                        {isMaskedBusy ? (
                          <p className="text-[11px] text-slate-500 italic">
                            সময়সূচিতে ব্যস্ত হিসেবে শেয়ার করা (মূল বিবরণ ব্যক্তিগত রাখা হয়েছে)
                          </p>
                        ) : (
                          ev.description &&
                          ev.category !== 'Meeting' && (
                            <p className="text-[11px] text-slate-600 leading-relaxed">
                              {ev.description}
                            </p>
                          )
                        )}

                        {ev.category === 'Meeting' && linkedMtg && (
                          <div className="pt-1.5 border-t border-slate-200/70 space-y-1.5">
                            <div className="flex items-center justify-between gap-2 text-[11px]">
                              <span className="text-slate-600 inline-flex items-center gap-1">
                                <Users className="w-3 h-3 text-purple-700" />
                                আমন্ত্রিত:{' '}
                                <strong className="text-slate-900 font-mono tabular-nums">
                                  {toBnDigits(
                                    linkedMtg.invitedEmployeeIds?.length ||
                                      linkedMtg.participants.length
                                  )}
                                </strong>
                              </span>

                              <span
                                className={`text-[10px] font-bold ${
                                  hasMinutesAdded ? 'text-emerald-800' : 'text-amber-800'
                                }`}
                              >
                                {hasMinutesAdded ? '• মিনিটস সম্পন্ন' : '• মিনিটস বাকি'}
                              </span>
                            </div>

                            <button
                              type="button"
                              onClick={() => handleOpenMeetingMinutes(ev)}
                              className={`w-full py-1.5 px-3 rounded-lg border text-[11px] font-bold transition-colors cursor-pointer flex items-center justify-center gap-1.5 ${
                                hasMinutesAdded
                                  ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border-emerald-200'
                                  : 'bg-purple-900 hover:bg-purple-800 text-white border-purple-900'
                              }`}
                            >
                              <FileText className="w-3.5 h-3.5" />
                              <span>
                                {hasMinutesAdded
                                  ? 'মিনিটস দেখুন'
                                  : canScheduleMeeting
                                  ? 'মিনিটস লিখুন'
                                  : 'বিবরণ দেখুন'}
                              </span>
                              <ArrowRight className="w-3 h-3" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: FULL 12-MONTH YEAR OVERVIEW */}
      {activeTab === 'year' && (
        <div className="space-y-4">
          {/* Annual Stats Bar */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <div className="bg-white p-3.5 rounded-xl border border-slate-200">
              <div className="text-xs text-slate-500">ঘোষিত ছুটি</div>
              <div className="text-xl font-bold font-mono tabular-nums text-rose-700 mt-0.5">
                {toBnDigits(annualStats.holidayDays)} দিন
              </div>
            </div>
            <div className="bg-white p-3.5 rounded-xl border border-slate-200">
              <div className="text-xs text-slate-500">একাডেমিক</div>
              <div className="text-xl font-bold font-mono tabular-nums text-emerald-800 mt-0.5">
                {toBnDigits(annualStats.academicCount)} টি
              </div>
            </div>
            <div className="bg-white p-3.5 rounded-xl border border-slate-200">
              <div className="text-xs text-slate-500">পরীক্ষা</div>
              <div className="text-xl font-bold font-mono tabular-nums text-amber-800 mt-0.5">
                {toBnDigits(annualStats.examCount)} টি
              </div>
            </div>
            <div className="bg-white p-3.5 rounded-xl border border-slate-200">
              <div className="text-xs text-slate-500">ইভেন্ট</div>
              <div className="text-xl font-bold font-mono tabular-nums text-sky-800 mt-0.5">
                {toBnDigits(annualStats.eventCount)} টি
              </div>
            </div>
            <div className="bg-white p-3.5 rounded-xl border border-slate-200">
              <div className="text-xs text-slate-500">মিটিং</div>
              <div className="text-xl font-bold font-mono tabular-nums text-purple-800 mt-0.5">
                {toBnDigits(annualStats.meetingCount)} টি
              </div>
            </div>
            <div className="bg-white p-3.5 rounded-xl border border-slate-200">
              <div className="text-xs text-slate-500">ব্যক্তিগত / শেয়ার্ড</div>
              <div className="text-xl font-bold font-mono tabular-nums text-teal-800 mt-0.5">
                {toBnDigits(annualStats.personalCount)} টি
              </div>
            </div>
          </div>

          {/* 12 Months Mini Grids */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {GREGORIAN_MONTHS_BN.map((mName, mIdx) => {
              const firstDay = new Date(selectedYear, mIdx, 1).getDay();
              const totalDays = new Date(selectedYear, mIdx + 1, 0).getDate();
              const blanks = Array.from({ length: firstDay });
              const days = Array.from({ length: totalDays }, (_, i) => i + 1);
              const monthStartBn = getBengaliDateInfo(formatIsoDate(selectedYear, mIdx, 1));
              const monthStartHj = getHijriDateInfo(formatIsoDate(selectedYear, mIdx, 1), hijriOffset);

              return (
                <div
                  key={mName}
                  className="bg-white rounded-xl border border-slate-200 p-3.5 shadow-2xs space-y-2.5"
                >
                  <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">
                        {mName} {toBnDigits(selectedYear)}
                      </h3>
                      <div className="text-[10px] text-slate-500">
                        {monthStartBn.monthName} · {monthStartHj.monthName}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedMonth(mIdx);
                        setActiveTab('month');
                      }}
                      className="text-[11px] font-semibold text-emerald-800 hover:underline cursor-pointer"
                    >
                      দেখুন →
                    </button>
                  </div>

                  <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-bold text-slate-500">
                    {WEEKDAYS_SHORT_BN.map((wd) => (
                      <div key={wd}>{wd}</div>
                    ))}
                  </div>

                  <div className="grid grid-cols-7 gap-1 text-center text-xs">
                    {blanks.map((_, i) => (
                      <div key={`b-${i}`} />
                    ))}
                    {days.map((day) => {
                      const dStr = formatIsoDate(selectedYear, mIdx, day);
                      const status = getDayOperationalStatus(dStr, policy, calendarEvents);
                      const dayLayerEvents = getLayerEventsForDate(dStr);
                      const hasExam = dayLayerEvents.some((e) => e.category === 'Exam');
                      const hasAcademic = dayLayerEvents.some((e) => e.category === 'Academic');
                      const hasMeeting = dayLayerEvents.some((e) => e.category === 'Meeting');
                      const hasEvent = dayLayerEvents.some((e) => e.category === 'Event');
                      const hasPersonal = dayLayerEvents.some((e) => e.category === 'Personal');
                      const isToday = dStr === todayStr;

                      let cellStyle = 'bg-slate-50 text-slate-800 hover:bg-slate-100';
                      if (status.isAnyHoliday) {
                        cellStyle = 'bg-rose-50 text-rose-800 border border-rose-200 font-bold';
                      } else if (hasExam) {
                        cellStyle = 'bg-amber-50 text-amber-900 border border-amber-300 font-bold';
                      } else if (hasMeeting) {
                        cellStyle = 'bg-purple-50 text-purple-900 border border-purple-200 font-bold';
                      } else if (hasAcademic) {
                        cellStyle = 'bg-emerald-50 text-emerald-900 border border-emerald-200 font-bold';
                      } else if (hasEvent) {
                        cellStyle = 'bg-sky-50 text-sky-900 border border-sky-200 font-bold';
                      } else if (hasPersonal) {
                        cellStyle = 'bg-teal-50 text-teal-900 border border-teal-300 font-bold';
                      }

                      return (
                        <button
                          key={dStr}
                          type="button"
                          title={
                            dayLayerEvents.length > 0
                              ? dayLayerEvents
                                  .map((e) => getCalendarEventDisplayTitle(e, currentUser.id))
                                  .join(', ')
                              : status.holidayTitle || dStr
                          }
                          onClick={() => {
                            setSelectedDate(dStr);
                            setSelectedMonth(mIdx);
                            setActiveTab('month');
                          }}
                          className={`py-1 rounded font-mono tabular-nums cursor-pointer ${cellStyle} ${
                            isToday ? 'ring-2 ring-emerald-800' : ''
                          }`}
                        >
                          {toBnDigits(day)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 3: EVENT SCHEDULE LIST */}
      {activeTab === 'list' && (
        <div className="space-y-3">
          <div className="bg-white p-3 rounded-xl border border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'ALL', label: 'সব' },
                  { id: 'Holiday', label: 'ছুটি' },
                  { id: 'Academic', label: 'একাডেমিক' },
                  { id: 'Exam', label: 'পরীক্ষা' },
                  { id: 'Event', label: 'ইভেন্ট' },
                  { id: 'Special_Working_Day', label: 'বিশেষ কর্মদিবস' },
                  { id: 'Meeting', label: 'মিটিং' },
                  { id: 'Personal', label: 'ব্যক্তিগত / শেয়ার্ড' },
                ] as const
              ).map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setListCategoryFilter(cat.id)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer border ${
                    listCategoryFilter === cat.id
                      ? 'bg-emerald-900 text-white border-emerald-900'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={listMonthFilter}
                onChange={(e) => setListMonthFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-slate-50 text-xs font-semibold"
              >
                <option value="ALL">সকল মাস</option>
                {GREGORIAN_MONTHS_BN.map((mName, idx) => (
                  <option key={mName} value={String(idx + 1)}>
                    {mName}
                  </option>
                ))}
              </select>

              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="খুঁজুন..."
                  className="pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 bg-slate-50 text-xs"
                />
              </div>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-2xs">
            {/* Mobile Card View */}
            <div className="md:hidden divide-y divide-slate-100">
              {filteredListEvents.length === 0 ? (
                <div className="py-8 px-4 text-center text-xs text-slate-500">
                  কোনো কার্যক্রম পাওয়া যায়নি।
                </div>
              ) : (
                filteredListEvents.map((ev) => {
                  const bn = getBengaliDateInfo(ev.startDate);
                  const hj = getHijriDateInfo(ev.startDate, hijriOffset);
                  const linkedMtg = ev.linkedMeetingId
                    ? meetingsById.get(ev.linkedMeetingId)
                    : undefined;
                  const isPersonal = isPersonalCalendarEvent(ev);
                  const isOwnPersonal = isCalendarEventOwnedByUser(ev, currentUser.id);
                  const isMaskedBusy = isCalendarEventBusyMaskedForUser(ev, currentUser.id);
                  const canModifyEv = isPersonal
                    ? isOwnPersonal
                    : isAdmin || (ev.category === 'Meeting' && isLeader);

                  return (
                    <div key={ev.id} className="p-3.5 space-y-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`px-2 py-0.5 rounded border text-[10px] font-bold ${
                              isMaskedBusy
                                ? 'bg-slate-200 text-slate-800 border-slate-300'
                                : getCategoryBadgeStyle(ev.category)
                            }`}
                          >
                            {isMaskedBusy ? 'ব্যস্ত (Busy)' : getCategoryLabelBn(ev.category)}
                          </span>
                          {isPersonal && isOwnPersonal && ev.visibility && (
                            <span className="px-1.5 py-0.5 rounded border border-teal-300 bg-teal-50 text-teal-900 font-bold text-[10px]">
                              {getCalendarEventVisibilityLabelBn(ev.visibility)}
                            </span>
                          )}
                          {isPersonal && !isOwnPersonal && ev.ownerEmployeeName && (
                            <span className="text-[10px] font-semibold text-slate-600">
                              · {ev.ownerEmployeeName}
                            </span>
                          )}
                          {!isPersonal && (ev.department || linkedMtg?.department) && (
                            <span className="text-[10px] font-semibold text-slate-600">
                              · {linkedMtg?.department || ev.department}
                            </span>
                          )}
                        </div>
                        <span className="font-mono font-bold text-slate-900 tabular-nums">
                          {ev.startDate}
                          {ev.endDate !== ev.startDate
                            ? ` → ${ev.endDate} (${toBnDigits(
                                enumerateDateRange(ev.startDate, ev.endDate).length
                              )} দিন)`
                            : ''}
                        </span>
                      </div>

                      <div className="font-bold text-sm text-slate-900">
                        {getCalendarEventDisplayTitle(ev, currentUser.id)}
                      </div>

                      <div className="text-[11px] text-slate-600 space-y-0.5">
                        <div className="text-amber-900">{bn.formattedFull} · {hj.formattedFull}</div>
                        {(ev.timeLabel || (!isMaskedBusy && ev.location)) && (
                          <div>
                            {ev.timeLabel && <span>{ev.timeLabel}</span>}
                            {ev.timeLabel && !isMaskedBusy && ev.location && <span> · </span>}
                            {!isMaskedBusy && ev.location && <span>{ev.location}</span>}
                          </div>
                        )}
                      </div>

                      {(canModifyEv || (ev.category === 'Meeting' && ev.linkedMeetingId)) && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          {ev.category === 'Meeting' && ev.linkedMeetingId && (
                            <button
                              type="button"
                              onClick={() => handleOpenMeetingMinutes(ev)}
                              className="px-2.5 py-1 rounded-lg border border-purple-200 bg-purple-50 hover:bg-purple-100 text-purple-900 font-semibold cursor-pointer inline-flex items-center gap-1"
                            >
                              <FileText className="w-3 h-3" />
                              {linkedMtg?.meetingStatus === 'Minutes_Added'
                                ? 'মিনিটস দেখুন'
                                : 'মিনিটস লিখুন'}
                            </button>
                          )}
                          {canModifyEv && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEditModal(ev)}
                                className="px-2.5 py-1 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 font-semibold cursor-pointer inline-flex items-center gap-1"
                              >
                                <Edit3 className="w-3 h-3" /> সম্পাদনা
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteEv(ev)}
                                className="p-1 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-700 font-bold">
                  <tr>
                    <th className="py-2.5 px-4">তারিখ</th>
                    <th className="py-2.5 px-4">বাংলা ও হিজরি</th>
                    <th className="py-2.5 px-4">ধরন</th>
                    <th className="py-2.5 px-4">শিরোনাম</th>
                    <th className="py-2.5 px-4">সময় ও স্থান</th>
                    <th className="py-2.5 px-4 text-right">অ্যাকশন</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredListEvents.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-500">
                        কোনো কার্যক্রম পাওয়া যায়নি।
                      </td>
                    </tr>
                  ) : (
                    filteredListEvents.map((ev) => {
                      const bn = getBengaliDateInfo(ev.startDate);
                      const hj = getHijriDateInfo(ev.startDate, hijriOffset);
                      const linkedMtg = ev.linkedMeetingId
                        ? meetingsById.get(ev.linkedMeetingId)
                        : undefined;
                      const isPersonal = isPersonalCalendarEvent(ev);
                      const isOwnPersonal = isCalendarEventOwnedByUser(ev, currentUser.id);
                      const isMaskedBusy = isCalendarEventBusyMaskedForUser(ev, currentUser.id);
                      const canModifyEv = isPersonal
                        ? isOwnPersonal
                        : isAdmin || (ev.category === 'Meeting' && isLeader);

                      return (
                        <tr key={ev.id} className="hover:bg-slate-50/70">
                          <td className="py-3 px-4 font-mono tabular-nums font-bold text-slate-900 whitespace-nowrap">
                            {ev.startDate}
                            {ev.endDate !== ev.startDate && (
                              <span className="block text-[11px] font-normal text-slate-500">
                                → {ev.endDate} ({toBnDigits(enumerateDateRange(ev.startDate, ev.endDate).length)} দিন)
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap text-slate-700">
                            <div className="font-semibold text-amber-900">{bn.formattedFull}</div>
                            <div className="text-[11px] text-sky-900">{hj.formattedFull}</div>
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <span
                              className={`px-2 py-0.5 rounded border text-[10px] font-bold ${
                                isMaskedBusy
                                  ? 'bg-slate-200 text-slate-800 border-slate-300'
                                  : getCategoryBadgeStyle(ev.category)
                              }`}
                            >
                              {isMaskedBusy ? 'ব্যস্ত (Busy)' : getCategoryLabelBn(ev.category)}
                            </span>
                            {isPersonal && isOwnPersonal && ev.visibility && (
                              <div className="text-[10px] text-teal-800 font-bold mt-0.5">
                                {getCalendarEventVisibilityLabelBn(ev.visibility)}
                              </div>
                            )}
                            {isPersonal && !isOwnPersonal && ev.ownerEmployeeName && (
                              <div className="text-[10px] text-slate-500 font-semibold mt-0.5">
                                {ev.ownerEmployeeName}
                                {ev.ownerDepartment ? ` (${ev.ownerDepartment})` : ''}
                              </div>
                            )}
                            {!isPersonal && (ev.department || linkedMtg?.department) && (
                              <div className="text-[10px] text-slate-500 font-semibold mt-0.5">
                                {linkedMtg?.department || ev.department}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4 max-w-sm">
                            <div className="font-bold text-slate-900">
                              {getCalendarEventDisplayTitle(ev, currentUser.id)}
                            </div>
                            {isMaskedBusy ? (
                              <div className="text-[11px] text-slate-500 italic mt-0.5">
                                ব্যক্তিগত সময়সূচি — শুধু ব্যস্ত (Busy) শেয়ার্ড
                              </div>
                            ) : (
                              ev.description && (
                                <div className="text-[11px] text-slate-600 mt-0.5">{ev.description}</div>
                              )
                            )}
                          </td>
                          <td className="py-3 px-4 text-[11px] text-slate-600">
                            {ev.timeLabel || (!isMaskedBusy && ev.location) ? (
                              <>
                                {ev.timeLabel && <div>{ev.timeLabel}</div>}
                                {!isMaskedBusy && ev.location && <div>{ev.location}</div>}
                              </>
                            ) : (
                              <span className="text-slate-400">পূর্ণদিবস</span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              {ev.category === 'Meeting' && ev.linkedMeetingId && (
                                <button
                                  type="button"
                                  onClick={() => handleOpenMeetingMinutes(ev)}
                                  className="px-2.5 py-1 rounded border border-purple-200 bg-purple-50 hover:bg-purple-100 text-purple-900 font-semibold cursor-pointer inline-flex items-center gap-1"
                                >
                                  <FileText className="w-3 h-3" />
                                  {linkedMtg?.meetingStatus === 'Minutes_Added'
                                    ? 'মিনিটস দেখুন'
                                    : 'মিনিটস লিখুন'}
                                </button>
                              )}
                              {canModifyEv && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openEditModal(ev)}
                                    className="px-2.5 py-1 rounded border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 font-semibold cursor-pointer inline-flex items-center gap-1"
                                  >
                                    <Edit3 className="w-3 h-3" /> সম্পাদনা
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteEv(ev)}
                                    className="p-1.5 rounded border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: ADMIN LEAVE POLICY & PER-EMPLOYEE QUOTA CONTROL */}
      {activeTab === 'leave-policy' && isAdmin && (
        <div className="space-y-4">
          {lpSavedBanner && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-semibold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{lpSavedBanner}</span>
            </div>
          )}

          {/* Year Selector & Rollover Control Strip */}
          <div className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 shadow-2xs space-y-3">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
                  <span className="font-bold text-slate-900">বাৎসরিক ছুটির বছর</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    সক্রিয় বছর:{' '}
                    <strong className="font-mono tabular-nums text-emerald-900">
                      {toBnDigits(institutionalLeavePolicy.year)}
                    </strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span
                    className={`font-semibold ${
                      policyInspectYear === institutionalLeavePolicy.year
                        ? 'text-emerald-800'
                        : policyInspectYear < institutionalLeavePolicy.year
                        ? 'text-amber-800'
                        : 'text-sky-800'
                    }`}
                  >
                    {policyInspectYear === institutionalLeavePolicy.year
                      ? 'বর্তমান সক্রিয় হিসাব'
                      : policyInspectYear < institutionalLeavePolicy.year
                      ? 'সংরক্ষিত আর্কাইভ হিসাব'
                      : 'নতুন বছর প্রস্তুতি (এখনো চালু হয়নি)'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500">
                  নতুন বছর চালু করলে আগের বছরের (যেমন {toBnDigits(institutionalLeavePolicy.year)}) ব্যবহৃত ছুটির হিসাব আলাদা আর্কাইভে অপরিবর্তিত থাকে এবং সবার প্রোফাইলে নতুন কোটা (০ ব্যবহৃত) শুরু হয়।
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
                  {availablePolicyYears.map((yr) => (
                    <button
                      key={yr}
                      type="button"
                      onClick={() => handleSelectPolicyYear(yr)}
                      className={`px-3 py-1.5 text-xs font-bold font-mono tabular-nums rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        policyInspectYear === yr
                          ? 'bg-emerald-900 text-white shadow-2xs'
                          : 'text-slate-700 hover:bg-white'
                      }`}
                    >
                      {toBnDigits(yr)}
                      {yr === institutionalLeavePolicy.year ? ' (সক্রিয়)' : ''}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    const maxYr = Math.max(...availablePolicyYears);
                    const nextYr = Math.min(2100, maxYr + 1);
                    if (!availablePolicyYears.includes(nextYr)) {
                      setDraftPolicyYears((prev) => [...prev, nextYr]);
                    }
                    handleSelectPolicyYear(nextYr);
                  }}
                  className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-300 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  + আরও বছর
                </button>
              </div>
            </div>
          </div>

          {/* Institutional Global Leave Policy Box */}
          <div className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 shadow-2xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
              <h2 className="text-base font-bold text-slate-900">
                প্রাতিষ্ঠানিক ছুটির নীতিমালা ({toBnDigits(policyInspectYear)})
              </h2>
              <span className="text-[11px] font-semibold text-slate-500">
                {policyInspectYear > institutionalLeavePolicy.year
                  ? `${toBnDigits(policyInspectYear)} সালের জন্য নিচের কোটা ঠিক করে "নতুন বছর চালু করুন" চাপুন`
                  : policyInspectYear < institutionalLeavePolicy.year
                  ? `${toBnDigits(policyInspectYear)} সালের সংরক্ষিত নীতিমালা`
                  : 'সকল সক্রিয় প্রোফাইলে প্রযোজ্য নীতিমালা'}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
              {/* Casual Leave (CL) */}
              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-900">নৈমিত্তিক ছুটি (CL)</span>
                  <button
                    type="button"
                    onClick={() => setLpClEnabled((v) => !v)}
                    className={`px-2 py-0.5 rounded text-[11px] font-bold cursor-pointer ${
                      lpClEnabled ? 'bg-emerald-800 text-white' : 'bg-slate-200 text-slate-700'
                    }`}
                  >
                    {lpClEnabled ? 'চালু' : 'বন্ধ'}
                  </button>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    বার্ষিক দিন
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="60"
                    disabled={!lpClEnabled}
                    value={lpClDays}
                    onChange={(e) => setLpClDays(Number(e.target.value))}
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-sm font-bold font-mono tabular-nums disabled:opacity-50"
                  />
                </div>
              </div>

              {/* Sick Leave (SL) */}
              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-900">সিক ছুটি (SL)</span>
                  <button
                    type="button"
                    onClick={() => setLpSlEnabled((v) => !v)}
                    className={`px-2 py-0.5 rounded text-[11px] font-bold cursor-pointer ${
                      lpSlEnabled ? 'bg-emerald-800 text-white' : 'bg-slate-200 text-slate-700'
                    }`}
                  >
                    {lpSlEnabled ? 'চালু' : 'বন্ধ'}
                  </button>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    বার্ষিক দিন
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="60"
                    disabled={!lpSlEnabled}
                    value={lpSlDays}
                    onChange={(e) => setLpSlDays(Number(e.target.value))}
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-sm font-bold font-mono tabular-nums disabled:opacity-50"
                  />
                </div>
              </div>

              {/* Earned Leave (EL) */}
              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-900">অর্জিত ছুটি (EL)</span>
                  <button
                    type="button"
                    onClick={() => setLpElEnabled((v) => !v)}
                    className={`px-2 py-0.5 rounded text-[11px] font-bold cursor-pointer ${
                      lpElEnabled ? 'bg-emerald-800 text-white' : 'bg-rose-700 text-white'
                    }`}
                  >
                    {lpElEnabled ? 'চালু' : 'বন্ধ'}
                  </button>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    বার্ষিক দিন
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="90"
                    disabled={!lpElEnabled}
                    value={lpElDays}
                    onChange={(e) => setLpElDays(Number(e.target.value))}
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-sm font-bold font-mono tabular-nums disabled:opacity-50"
                  />
                </div>
              </div>
            </div>

            {/* Secondary Controls: Weekly Holidays, Hijri Offset, Academic Year Title */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 pt-2 border-t border-slate-100 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">শিক্ষাবর্ষ</label>
                <input
                  type="text"
                  value={lpYearLabel}
                  onChange={(e) => setLpYearLabel(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-slate-50"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">হিজরি সমন্বয়</label>
                <div className="flex gap-1.5">
                  {([-1, 0, 1] as const).map((off) => (
                    <button
                      key={off}
                      type="button"
                      onClick={() => setLpHijriOffset(off)}
                      className={`flex-1 py-1.5 rounded-lg font-bold border cursor-pointer ${
                        lpHijriOffset === off
                          ? 'bg-sky-800 text-white border-sky-800'
                          : 'bg-slate-50 text-slate-700 border-slate-300'
                      }`}
                    >
                      {off === -1 ? '-১ দিন' : off === 0 ? '০' : '+১ দিন'}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">ডিউটি ছুটি</label>
                <button
                  type="button"
                  onClick={() => setLpDlEnabled((v) => !v)}
                  className={`w-full py-1.5 px-3 rounded-lg border font-bold cursor-pointer ${
                    lpDlEnabled
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                      : 'bg-slate-100 border-slate-300 text-slate-600'
                  }`}
                >
                  {lpDlEnabled ? '✓ চালু' : 'বন্ধ'}
                </button>
              </div>
            </div>

            {/* Weekly Holidays */}
            <div className="pt-2 border-t border-slate-100 text-xs space-y-1.5">
              <label className="block font-bold text-slate-700">সাপ্তাহিক ছুটি</label>
              <div className="flex flex-wrap gap-1.5">
                {['Friday', 'Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday'].map(
                  (day) => {
                    const active = policy.weeklyHolidays.includes(day);
                    return (
                      <button
                        key={day}
                        type="button"
                        onClick={() => {
                          const updated = active
                            ? policy.weeklyHolidays.filter((d) => d !== day)
                            : [...policy.weeklyHolidays, day];
                          updatePolicy({ weeklyHolidays: updated });
                        }}
                        className={`px-2.5 py-1 rounded-lg font-semibold border cursor-pointer ${
                          active
                            ? 'bg-rose-700 text-white border-rose-700'
                            : 'bg-slate-50 text-slate-700 border-slate-200'
                        }`}
                      >
                        {day}
                      </button>
                    );
                  }
                )}
              </div>
            </div>

            {/* Action Save & Rollover Buttons */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 pt-3 border-t border-slate-100 text-xs">
              <div className="text-[11px] text-slate-500">
                {policyInspectYear !== institutionalLeavePolicy.year ? (
                  <span>
                    সক্রিয় বছর পরিবর্তন করে{' '}
                    <strong className="text-slate-800">{toBnDigits(policyInspectYear)}</strong> করতে চাইলে ডান পাশের “নতুন বছর চালু করুন” চাপুন।
                  </span>
                ) : (
                  <span>সবাই স্বয়ংক্রিয়ভাবে সিংক হয়; প্রোফাইল আলাদা করে রিফ্রেশ করতে হয় না।</span>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => handleSaveLeavePolicy('non_custom')}
                  className="px-3.5 py-2 rounded-lg border border-emerald-800 text-emerald-900 bg-emerald-50 hover:bg-emerald-100 font-bold cursor-pointer whitespace-nowrap shrink-0"
                >
                  সংরক্ষণ (কাস্টম অক্ষত)
                </button>
                <button
                  type="button"
                  onClick={() => handleSaveLeavePolicy('all')}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-bold cursor-pointer whitespace-nowrap shrink-0"
                >
                  {toBnDigits(policyInspectYear)}-এর সবার কোটায় প্রয়োগ
                </button>
                {policyInspectYear !== institutionalLeavePolicy.year && (
                  <button
                    type="button"
                    onClick={() => setShowActivateYearConfirm(true)}
                    className="px-4 py-2 rounded-lg bg-emerald-900 hover:bg-emerald-800 text-white font-bold cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                    <span>নতুন বছর ({toBnDigits(policyInspectYear)}) চালু করুন</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Per-Employee Leave Quota Table */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-2xs overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <Users className="w-4 h-4 text-emerald-800" />
                  <span>কর্মীভেদে ছুটির কোটা ও ব্যবহার ({toBnDigits(policyInspectYear)})</span>
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  কে কত দিন ছুটি নিয়েছে (ব্যবহৃত) এবং কত দিন বাকি আছে তা একসাথে দেখুন।
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={empSearch}
                    onChange={(e) => setEmpSearch(e.target.value)}
                    placeholder="নাম বা আইডি খুঁজুন..."
                    className="pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 bg-slate-50 text-xs"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleExportLeaveSummaryExcel}
                  className="px-3.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-200 text-xs font-bold cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700" />
                  <span>এক্সেল ডাউনলোড ({toBnDigits(policyInspectYear)})</span>
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-700 font-bold">
                  <tr>
                    <th className="py-2.5 px-4">শিক্ষক / স্টাফ</th>
                    <th className="py-2.5 px-4">CL (বাকি/মোট)</th>
                    <th className="py-2.5 px-4">SL (বাকি/মোট)</th>
                    <th className="py-2.5 px-4">EL (বাকি/মোট)</th>
                    <th className="py-2.5 px-4">DL ব্যবহৃত</th>
                    <th className="py-2.5 px-4">মোট গৃহীত</th>
                    <th className="py-2.5 px-4">ধরন</th>
                    <th className="py-2.5 px-4 text-right">সমন্বয়</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredEmployees.map((emp) => {
                    const bal = getEmployeeLeaveBalance(emp.id, policyInspectYear);
                    const totalTaken =
                      bal.casualLeaveUsed +
                      bal.sickLeaveUsed +
                      bal.earnedLeaveUsed +
                      bal.dutyLeaveUsed;
                    const yrPolicy = getEffectiveYearlyPolicySnapshot(
                      institutionalLeavePolicy,
                      policyInspectYear
                    );
                    return (
                      <tr key={emp.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4">
                          <div className="font-bold text-slate-900">{emp.nameBn || emp.name}</div>
                          <div className="text-[11px] text-slate-500">
                            {emp.id} · {emp.department}
                          </div>
                        </td>
                        <td className="py-2.5 px-4 font-mono tabular-nums">
                          <div>
                            <span className="font-bold text-slate-900">
                              {toBnDigits(Math.max(0, bal.casualLeaveTotal - bal.casualLeaveUsed))}
                            </span>
                            <span className="text-slate-400"> / {toBnDigits(bal.casualLeaveTotal)}</span>
                          </div>
                          <div className="text-[10px] text-slate-500">
                            ব্যবহৃত {toBnDigits(bal.casualLeaveUsed)} দিন
                          </div>
                        </td>
                        <td className="py-2.5 px-4 font-mono tabular-nums">
                          <div>
                            <span className="font-bold text-slate-900">
                              {toBnDigits(Math.max(0, bal.sickLeaveTotal - bal.sickLeaveUsed))}
                            </span>
                            <span className="text-slate-400"> / {toBnDigits(bal.sickLeaveTotal)}</span>
                          </div>
                          <div className="text-[10px] text-slate-500">
                            ব্যবহৃত {toBnDigits(bal.sickLeaveUsed)} দিন
                          </div>
                        </td>
                        <td className="py-2.5 px-4 font-mono tabular-nums">
                          {bal.earnedLeaveTotal === 0 && !yrPolicy.earnedLeaveEnabled && !bal.isCustomQuota ? (
                            <span className="text-rose-700 font-semibold">বন্ধ</span>
                          ) : (
                            <>
                              <div>
                                <span className="font-bold text-slate-900">
                                  {toBnDigits(Math.max(0, bal.earnedLeaveTotal - bal.earnedLeaveUsed))}
                                </span>
                                <span className="text-slate-400"> / {toBnDigits(bal.earnedLeaveTotal)}</span>
                              </div>
                              <div className="text-[10px] text-slate-500">
                                ব্যবহৃত {toBnDigits(bal.earnedLeaveUsed)} দিন
                              </div>
                            </>
                          )}
                        </td>
                        <td className="py-2.5 px-4 font-mono tabular-nums text-slate-700">
                          {toBnDigits(bal.dutyLeaveUsed)} দিন
                        </td>
                        <td className="py-2.5 px-4 font-mono tabular-nums font-bold text-emerald-900">
                          {toBnDigits(totalTaken)} দিন
                        </td>
                        <td className="py-2.5 px-4">
                          <span
                            className={`text-[11px] font-semibold ${
                              bal.isCustomQuota ? 'text-amber-800' : 'text-emerald-800'
                            }`}
                          >
                            {bal.isCustomQuota ? 'কাস্টম' : 'সাধারণ'}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => openEmpQuotaModal(emp)}
                            className="px-2.5 py-1 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-semibold cursor-pointer inline-flex items-center gap-1"
                          >
                            <Edit3 className="w-3 h-3" /> এডিট
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* CONFIRMATION MODAL: ACTIVATE NEW LEAVE YEAR */}
      {showActivateYearConfirm && isAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 border border-slate-200 shadow-xl space-y-4">
            <div className="flex items-start justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  নতুন বছর ({toBnDigits(policyInspectYear)}) চালু করবেন?
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  বর্তমান সক্রিয় বছর: {toBnDigits(institutionalLeavePolicy.year)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowActivateYearConfirm(false)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2 text-xs text-slate-700 leading-relaxed bg-slate-50 p-3.5 rounded-xl border border-slate-200">
              <p>
                • <strong>{toBnDigits(institutionalLeavePolicy.year)} সালের রেকর্ড সংরক্ষণ:</strong>{' '}
                প্রত্যেক কর্মীর আগের বছরের ব্যবহৃত ও বাকি ছুটির হিসাব আলাদা আর্কাইভে সম্পূর্ণ অক্ষত থাকবে।
              </p>
              <p>
                • <strong>নতুন বছরের সতেজ কোটা:</strong> সকল শিক্ষক ও স্টাফের প্রোফাইলে স্বয়ংক্রিয়ভাবে{' '}
                {toBnDigits(policyInspectYear)} সালের নতুন কোটা (CL {toBnDigits(lpClEnabled ? lpClDays : 0)} · SL {toBnDigits(lpSlEnabled ? lpSlDays : 0)} · EL {toBnDigits(lpElEnabled ? lpElDays : 0)}) ০ ব্যবহৃত হিসেবে প্রদর্শিত হবে।
              </p>
              <p>
                • <strong>কাস্টম কোটা রিসেট:</strong> নতুন বছরের সাধারণ নীতিমালা সবার ক্ষেত্রে প্রযোজ্য হবে (প্রয়োজনে পরে আলাদা করে এডিট করা যাবে)।
              </p>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowActivateYearConfirm(false)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-slate-700 text-xs font-semibold cursor-pointer"
              >
                বাতিল
              </button>
              <button
                type="button"
                onClick={handleConfirmActivateNewYear}
                className="px-4 py-2 rounded-lg bg-emerald-900 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer flex items-center gap-1.5"
              >
                <CheckCircle2 className="w-3.5 h-3.5 text-amber-300" />
                <span>হ্যাঁ, {toBnDigits(policyInspectYear)} চালু করুন</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 1: ADD / EDIT CALENDAR EVENT, PERSONAL EVENT, OR MEETING */}
      {showEventModal && canCreatePersonalEvent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-xl w-full max-h-[90vh] overflow-y-auto p-4 sm:p-6 border border-slate-200 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-bold text-slate-900">
                {editingEventId
                  ? evCategory === 'Personal'
                    ? 'ব্যক্তিগত ইভেন্ট সম্পাদনা'
                    : evCategory === 'Meeting'
                    ? 'মিটিং সম্পাদনা'
                    : 'কার্যক্রম সম্পাদনা'
                  : evCategory === 'Personal'
                  ? 'নতুন ব্যক্তিগত ক্যালেন্ডার ইভেন্ট'
                  : 'নতুন তারিখ যোগ'}
              </h3>
              <button
                type="button"
                onClick={() => setShowEventModal(false)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEvent} className="space-y-3.5 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1.5">ধরন *</label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {(
                    [
                      { val: 'Personal', label: 'ব্যক্তিগত ক্যালেন্ডার', minRole: 'any' },
                      { val: 'Meeting', label: 'মিটিং / সভা', minRole: 'leader' },
                      { val: 'Holiday', label: 'ছুটি', minRole: 'admin' },
                      { val: 'Academic', label: 'একাডেমিক', minRole: 'admin' },
                      { val: 'Exam', label: 'পরীক্ষা', minRole: 'admin' },
                      { val: 'Event', label: 'ইভেন্ট', minRole: 'admin' },
                      { val: 'Special_Working_Day', label: 'বিশেষ কর্মদিবস', minRole: 'admin' },
                    ] as const
                  )
                    .filter((cat) => {
                      if (editingEventId) {
                        if (evCategory === 'Personal') return cat.val === 'Personal';
                        if (cat.val === 'Personal') return false;
                      }
                      if (cat.minRole === 'any') return true;
                      if (cat.minRole === 'leader') return canScheduleMeeting;
                      return isAdmin;
                    })
                    .map((cat) => (
                      <button
                        key={cat.val}
                        type="button"
                        onClick={() => {
                          setEvCategory(cat.val);
                          if (cat.val === 'Meeting' && !evLocation) {
                            setEvLocation('ইনস্টিটিউট কনফারেন্স রুম');
                          }
                        }}
                        className={`py-2 px-2 rounded-lg font-bold border cursor-pointer transition-colors ${
                          evCategory === cat.val
                            ? cat.val === 'Meeting'
                              ? 'bg-purple-900 text-white border-purple-900'
                              : cat.val === 'Personal'
                              ? 'bg-teal-800 text-white border-teal-800'
                              : 'bg-emerald-900 text-white border-emerald-900'
                            : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
                        }`}
                      >
                        {cat.label}
                      </button>
                    ))}
                </div>
              </div>

              {(evCategory === 'Meeting' || evCategory === 'Personal' || editingEventId) && (
                <div>
                  <label className="block font-bold text-slate-700 mb-1">শিরোনাম *</label>
                  <input
                    type="text"
                    required
                    value={evTitle}
                    onChange={(e) => setEvTitle(e.target.value)}
                    placeholder={
                      evCategory === 'Personal'
                        ? 'যেমন: ডক্টরের অ্যাপয়েন্টমেন্ট / ব্যক্তিগত গবেষণা...'
                        : 'শিরোনাম লিখুন...'
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-slate-50 text-slate-900"
                  />
                </div>
              )}

              {evCategory === 'Personal' && (
                <div className="p-3.5 rounded-xl border border-teal-200 bg-teal-50/50 space-y-2.5">
                  <div className="font-bold text-teal-950">
                    গুগল ক্যালেন্ডার প্রাইভেসি ও শেয়ারিং সেটিংস
                  </div>
                  <div className="grid grid-cols-1 gap-2">
                    <button
                      type="button"
                      onClick={() => setEvVisibility('private')}
                      className={`p-2.5 rounded-lg border text-left cursor-pointer flex items-start gap-2.5 transition-colors ${
                        evVisibility === 'private'
                          ? 'bg-teal-900 text-white border-teal-900'
                          : 'bg-white text-slate-800 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <Lock className="w-4 h-4 shrink-0 mt-0.5" />
                      <div>
                        <div className="font-bold">শুধু আমি (ব্যক্তিগত)</div>
                        <div
                          className={`text-[11px] ${
                            evVisibility === 'private' ? 'text-teal-100' : 'text-slate-500'
                          }`}
                        >
                          অন্য কেউ এই ইভেন্ট বা ব্যস্ত সময় দেখতে পাবে না।
                        </div>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setEvVisibility('shared_busy');
                        setEvIsBusy(true);
                      }}
                      className={`p-2.5 rounded-lg border text-left cursor-pointer flex items-start gap-2.5 transition-colors ${
                        evVisibility === 'shared_busy'
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-800 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <EyeOff className="w-4 h-4 shrink-0 mt-0.5" />
                      <div>
                        <div className="font-bold">সবার সাথে শেয়ার — শুধু &ldquo;ব্যস্ত (Busy)&rdquo; দেখাবে</div>
                        <div
                          className={`text-[11px] ${
                            evVisibility === 'shared_busy' ? 'text-slate-200' : 'text-slate-500'
                          }`}
                        >
                          সহকর্মীরা ক্যালেন্ডারে ওই তারিখে আপনাকে ব্যস্ত দেখবেন, কিন্তু মূল শিরোনাম বা বিবরণ গোপন থাকবে।
                        </div>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setEvVisibility('shared_details')}
                      className={`p-2.5 rounded-lg border text-left cursor-pointer flex items-start gap-2.5 transition-colors ${
                        evVisibility === 'shared_details'
                          ? 'bg-emerald-900 text-white border-emerald-900'
                          : 'bg-white text-slate-800 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <Globe className="w-4 h-4 shrink-0 mt-0.5" />
                      <div>
                        <div className="font-bold">সবার সাথে শেয়ার — পুরো বিবরণ দেখাবে</div>
                        <div
                          className={`text-[11px] ${
                            evVisibility === 'shared_details' ? 'text-emerald-100' : 'text-slate-500'
                          }`}
                        >
                          সহকর্মীরা ক্যালেন্ডারে এই ইভেন্টের শিরোনাম, সময় ও বিবরণ দেখতে পাবেন।
                        </div>
                      </div>
                    </button>
                  </div>

                  <label className="inline-flex items-center gap-2 pt-1 text-[11px] font-semibold text-teal-950 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={evVisibility === 'shared_busy' ? true : evIsBusy}
                      disabled={evVisibility === 'shared_busy'}
                      onChange={(e) => setEvIsBusy(e.target.checked)}
                      className="rounded border-teal-300 accent-teal-800"
                    />
                    <span>সময়সূচিতে ব্যস্ত (Busy) হিসেবে চিহ্নিত রাখুন</span>
                  </label>
                </div>
              )}

              {evCategory === 'Meeting' ? (
                <>
                  {/* Meeting Department Chips + Input */}
                  <div className="space-y-1.5">
                    <label className="block font-bold text-slate-700">বিভাগ *</label>
                    <div className="flex flex-wrap gap-1.5">
                      {departmentOptions.map((dept) => (
                        <button
                          key={dept}
                          type="button"
                          onClick={() => setEvDepartment(dept)}
                          className={`px-2.5 py-1 rounded-md border text-[11px] font-semibold cursor-pointer ${
                            evDepartment === dept
                              ? 'bg-purple-900 text-white border-purple-900'
                              : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {dept}
                        </button>
                      ))}
                    </div>
                    <input
                      type="text"
                      value={evDepartment}
                      onChange={(e) => setEvDepartment(e.target.value)}
                      placeholder="অথবা কাস্টম বিভাগ..."
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-slate-50 text-slate-900"
                    />
                  </div>

                  {/* Date + Start/End Time */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">তারিখ *</label>
                      <input
                        type="date"
                        required
                        value={evStartDate}
                        onChange={(e) => {
                          setEvStartDate(e.target.value);
                          setEvEndDate(e.target.value);
                        }}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-slate-50"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">শুরু *</label>
                      <input
                        type="time"
                        required
                        value={evStartTime}
                        onChange={(e) => setEvStartTime(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-slate-50 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">শেষ</label>
                      <input
                        type="time"
                        value={evEndTime}
                        onChange={(e) => setEvEndTime(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-slate-50 font-mono"
                      />
                    </div>
                  </div>

                  {/* Venue, Chairperson, Secretary */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">স্থান</label>
                      <input
                        type="text"
                        value={evLocation}
                        onChange={(e) => setEvLocation(e.target.value)}
                        placeholder="কনফারেন্স রুম"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-slate-50"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">সভাপতি</label>
                      <input
                        type="text"
                        value={evChairperson}
                        onChange={(e) => setEvChairperson(e.target.value)}
                        placeholder="সভাপতি"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-slate-50"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">সঞ্চালক</label>
                      <input
                        type="text"
                        value={evSecretary}
                        onChange={(e) => setEvSecretary(e.target.value)}
                        placeholder="সঞ্চালক"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-slate-50"
                      />
                    </div>
                  </div>

                  {/* Agenda */}
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">
                      আলোচ্যসূচি (প্রতি লাইনে একটি)
                    </label>
                    <textarea
                      rows={2}
                      value={evAgendaText}
                      onChange={(e) => setEvAgendaText(e.target.value)}
                      placeholder="আলোচ্য বিষয়..."
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-slate-50"
                    />
                  </div>

                  {/* Participants Selector */}
                  <div className="space-y-2 p-3 rounded-xl border border-slate-200 bg-slate-50/70">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="font-bold text-slate-800 inline-flex items-center gap-1.5">
                        <Users className="w-3.5 h-3.5 text-purple-800" />
                        <span>আমন্ত্রিত সদস্য ({toBnDigits(evInvitedIds.length)})</span>
                      </label>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <button
                          type="button"
                          onClick={selectDepartmentEmployees}
                          className="px-2 py-1 rounded bg-white border border-purple-200 text-purple-900 font-semibold hover:bg-purple-50 cursor-pointer"
                        >
                          {evDepartment === 'সকল বিভাগ' ? 'সকল স্টাফ' : `${evDepartment}`}
                        </button>
                        <button
                          type="button"
                          onClick={() => setEvInvitedIds(employees.map((e) => e.id))}
                          className="px-2 py-1 rounded bg-white border border-slate-300 text-slate-700 font-semibold hover:bg-slate-100 cursor-pointer"
                        >
                          সবাই
                        </button>
                        {evInvitedIds.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setEvInvitedIds([])}
                            className="px-2 py-1 rounded bg-white border border-rose-200 text-rose-700 font-semibold hover:bg-rose-50 cursor-pointer"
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
                        value={evParticipantSearch}
                        onChange={(e) => setEvParticipantSearch(e.target.value)}
                        placeholder="নাম খুঁজুন..."
                        className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                      />
                    </div>

                    <div className="max-h-36 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5 pr-1">
                      {filteredModalEmployees.map((emp) => {
                        const checked = evInvitedIds.includes(emp.id);
                        return (
                          <button
                            key={emp.id}
                            type="button"
                            onClick={() => toggleInvitedEmployee(emp.id)}
                            className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-left transition-colors cursor-pointer ${
                              checked
                                ? 'bg-purple-900 text-white border-purple-900'
                                : 'bg-white text-slate-800 border-slate-200 hover:bg-slate-100'
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="font-bold text-[11px] truncate">
                                {emp.nameBn || emp.name}
                              </div>
                              <div
                                className={`text-[10px] truncate ${
                                  checked ? 'text-purple-200' : 'text-slate-500'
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
                </>
              ) : (
                <>
                  {editingEventId || evCategory === 'Personal' ? (
                    <div className="space-y-2">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block font-bold text-slate-700 mb-1">
                            শুরুর তারিখ (থেকে) *
                          </label>
                          <input
                            type="date"
                            required
                            value={evStartDate}
                            onChange={(e) => {
                              setEvStartDate(e.target.value);
                              if (evEndDate < e.target.value) setEvEndDate(e.target.value);
                            }}
                            className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-slate-50 font-mono"
                          />
                        </div>
                        <div>
                          <label className="block font-bold text-slate-700 mb-1">
                            শেষ তারিখ (পর্যন্ত) *
                          </label>
                          <input
                            type="date"
                            value={evEndDate}
                            min={evStartDate}
                            onChange={(e) => setEvEndDate(e.target.value)}
                            className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-slate-50 font-mono"
                          />
                        </div>
                      </div>
                      {evStartDate && (
                        <div className="px-3 py-1.5 rounded-lg bg-emerald-50/70 border border-emerald-200 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <span className="font-bold text-emerald-950">
                            মোট দিন:{' '}
                            <span className="px-1.5 py-0.5 rounded bg-emerald-800 text-white font-mono">
                              {toBnDigits(
                                enumerateDateRange(
                                  evStartDate,
                                  evEndDate >= evStartDate ? evEndDate : evStartDate
                                ).length
                              )}{' '}
                              দিন
                            </span>
                          </span>
                          <span className="text-slate-600">
                            {evStartDate === evEndDate
                              ? `${getBengaliDateInfo(evStartDate).formattedFull} · ${
                                  getHijriDateInfo(evStartDate, hijriOffset).formattedShort
                                }`
                              : `${getBengaliDateInfo(evStartDate).formattedShort} → ${
                                  getBengaliDateInfo(evEndDate).formattedShort
                                }`}
                          </span>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <div className="flex items-center justify-between">
                        <label className="font-bold text-slate-800">
                          তারিখ রেঞ্জ ও শিরোনাম তালিকা ({toBnDigits(evBatchRows.length)} টি সারি)
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            const lastRow = evBatchRows[evBatchRows.length - 1];
                            const nextStart = lastRow?.endDate || selectedDate || todayStr;
                            setEvBatchRows((prev) => [
                              ...prev,
                              { title: '', startDate: nextStart, endDate: nextStart },
                            ]);
                          }}
                          className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-200 font-bold cursor-pointer inline-flex items-center gap-1"
                        >
                          <PlusCircle className="w-3.5 h-3.5 text-emerald-700" />
                          <span>+ আরও ছুটি / তারিখ যোগ</span>
                        </button>
                      </div>

                      <div className="space-y-2.5 max-h-64 overflow-y-auto pr-0.5">
                        {evBatchRows.map((row, idx) => {
                          const normalizedRowEnd =
                            row.endDate && row.endDate >= row.startDate
                              ? row.endDate
                              : row.startDate;
                          const dayCount = row.startDate
                            ? enumerateDateRange(row.startDate, normalizedRowEnd).length
                            : 1;

                          return (
                            <div
                              key={idx}
                              className="p-3 rounded-xl border border-slate-200 bg-slate-50/80 space-y-2"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <input
                                  type="text"
                                  required
                                  value={row.title}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setEvBatchRows((prev) => {
                                      const copy = [...prev];
                                      copy[idx] = { ...copy[idx], title: val };
                                      return copy;
                                    });
                                  }}
                                  placeholder={`${toBnDigits(idx + 1)}. শিরোনাম লিখুন (যেমন: ঈদুল ফিতরের ছুটি)...`}
                                  className="flex-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-900 font-semibold"
                                />
                                {evBatchRows.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setEvBatchRows((prev) => prev.filter((_, i) => i !== idx))
                                    }
                                    title="সারি মুছুন"
                                    className="p-1.5 rounded-lg border border-rose-200 bg-white text-rose-700 hover:bg-rose-50 cursor-pointer shrink-0"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>

                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                <div>
                                  <label className="block text-[11px] font-bold text-slate-600 mb-0.5">
                                    শুরুর তারিখ (থেকে) *
                                  </label>
                                  <input
                                    type="date"
                                    required
                                    value={row.startDate}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setEvBatchRows((prev) => {
                                        const copy = [...prev];
                                        const curEnd = copy[idx].endDate;
                                        copy[idx] = {
                                          ...copy[idx],
                                          startDate: val,
                                          endDate: curEnd < val ? val : curEnd,
                                        };
                                        return copy;
                                      });
                                    }}
                                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono"
                                  />
                                </div>

                                <div>
                                  <label className="block text-[11px] font-bold text-slate-600 mb-0.5">
                                    শেষ তারিখ (পর্যন্ত) *
                                  </label>
                                  <input
                                    type="date"
                                    required
                                    min={row.startDate}
                                    value={row.endDate}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      setEvBatchRows((prev) => {
                                        const copy = [...prev];
                                        copy[idx] = { ...copy[idx], endDate: val };
                                        return copy;
                                      });
                                    }}
                                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white font-mono"
                                  />
                                </div>
                              </div>

                              {row.startDate && (
                                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px]">
                                  <span className="inline-flex items-center gap-1.5 font-bold text-emerald-900">
                                    <span className="px-2 py-0.5 rounded bg-emerald-800 text-white font-mono tabular-nums">
                                      {toBnDigits(dayCount)} দিন
                                    </span>
                                    {row.startDate !== normalizedRowEnd && (
                                      <span className="font-mono text-slate-600">
                                        ({row.startDate} → {normalizedRowEnd})
                                      </span>
                                    )}
                                  </span>
                                  <span className="text-slate-500">
                                    {row.startDate === normalizedRowEnd
                                      ? `${getBengaliDateInfo(row.startDate).formattedShort} · ${
                                          getHijriDateInfo(row.startDate, hijriOffset).formattedShort
                                        }`
                                      : `${getBengaliDateInfo(row.startDate).formattedShort} → ${
                                          getBengaliDateInfo(normalizedRowEnd).formattedShort
                                        }`}
                                  </span>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">সময় (ঐচ্ছিক)</label>
                      <input
                        type="text"
                        value={evTimeLabel}
                        onChange={(e) => setEvTimeLabel(e.target.value)}
                        placeholder="সকাল ১০:০০ - ১২:০০"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-slate-50"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">স্থান (ঐচ্ছিক)</label>
                      <input
                        type="text"
                        value={evLocation}
                        onChange={(e) => setEvLocation(e.target.value)}
                        placeholder={evCategory === 'Personal' ? 'যেমন: অনলাইন / বাসা' : 'অডিটোরিয়াম'}
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-slate-50"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">বিবরণ (ঐচ্ছিক)</label>
                    <textarea
                      rows={2}
                      value={evDescription}
                      onChange={(e) => setEvDescription(e.target.value)}
                      placeholder="সংক্ষিপ্ত বিবরণ..."
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-slate-50"
                    />
                  </div>
                </>
              )}

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowEventModal(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 text-slate-700 font-semibold cursor-pointer"
                >
                  বাতিল
                </button>
                <button
                  type="submit"
                  className={`px-5 py-2 rounded-lg text-white font-semibold cursor-pointer ${
                    evCategory === 'Meeting'
                      ? 'bg-purple-900 hover:bg-purple-800'
                      : evCategory === 'Personal'
                      ? 'bg-teal-800 hover:bg-teal-900'
                      : 'bg-emerald-900 hover:bg-emerald-800'
                  }`}
                >
                  সংরক্ষণ করুন
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* CONFIRM DELETE EVENT MODAL */}
      {confirmDeleteEv && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 border border-slate-200 shadow-xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-xl bg-rose-50 text-rose-700 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-bold text-slate-900">ক্যালেন্ডার থেকে মুছে ফেলবেন?</h3>
                <p className="text-xs text-slate-600">
                  <strong>&ldquo;{confirmDeleteEv.title}&rdquo;</strong> ({confirmDeleteEv.startDate}) মুছে ফেলা হবে।
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100 text-xs">
              <button
                type="button"
                onClick={() => setConfirmDeleteEv(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-slate-700 font-semibold cursor-pointer"
              >
                বাতিল
              </button>
              <button
                type="button"
                onClick={() => {
                  deleteCalendarEvent(confirmDeleteEv.id);
                  setConfirmDeleteEv(null);
                }}
                className="px-4 py-2 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-semibold cursor-pointer"
              >
                মুছে ফেলুন
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2: PER-EMPLOYEE LEAVE QUOTA EDITOR */}
      {editingQuotaEmp && isAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 border border-slate-200 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  ছুটির কোটা সমন্বয় ({toBnDigits(policyInspectYear)})
                </h3>
                <p className="text-xs text-slate-500">
                  {editingQuotaEmp.nameBn || editingQuotaEmp.name} ({editingQuotaEmp.id})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingQuotaEmp(null)}
                className="p-1 text-slate-400 hover:text-slate-600 rounded cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEmpQuota} className="space-y-3.5 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">নৈমিত্তিক ছুটি (CL)</label>
                <input
                  type="number"
                  min="0"
                  max="60"
                  value={quotaCl}
                  onChange={(e) => setQuotaCl(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-slate-50 font-mono font-bold"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">সিক ছুটি (SL)</label>
                <input
                  type="number"
                  min="0"
                  max="60"
                  value={quotaSl}
                  onChange={(e) => setQuotaSl(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-slate-50 font-mono font-bold"
                />
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">অর্জিত ছুটি (EL)</label>
                <input
                  type="number"
                  min="0"
                  max="90"
                  value={quotaEl}
                  onChange={(e) => setQuotaEl(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-slate-50 font-mono font-bold"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => {
                    updateEmployeeLeaveQuota(
                      editingQuotaEmp.id,
                      { isCustomQuota: false },
                      policyInspectYear
                    );
                    setEditingQuotaEmp(null);
                  }}
                  className="px-3 py-2 rounded-lg border border-slate-300 text-slate-700 font-semibold cursor-pointer inline-flex items-center gap-1"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> রিসেট
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingQuotaEmp(null)}
                    className="px-3.5 py-2 rounded-lg border border-slate-300 text-slate-700 font-semibold cursor-pointer"
                  >
                    বাতিল
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-lg bg-emerald-900 hover:bg-emerald-800 text-white font-semibold cursor-pointer"
                  >
                    সংরক্ষণ
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
