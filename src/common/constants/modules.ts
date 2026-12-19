export const APP_MODULES = [
  // General
  { key: 'DASHBOARD', label: 'Dashboard', group: 'General' },
  { key: 'CALENDAR_EVENTS', label: 'Calendar & Events', group: 'General' },

  // HR Management
  { key: 'HR_DASHBOARD', label: 'HR Dashboard', group: 'HR Management' },
  { key: 'EMPLOYEE_MANAGEMENT', label: 'Employee Management', group: 'HR Management' },
  { key: 'ATTENDANCE_SHIFTS', label: 'Attendance & Shifts', group: 'HR Management' },
  { key: 'LEAVE_MANAGEMENT', label: 'Leave Management', group: 'HR Management' },
  { key: 'PAYROLL_MANAGEMENT', label: 'Payroll Management', group: 'HR Management' },
  { key: 'RECRUITMENT_ONBOARDING', label: 'Recruitment & Onboarding', group: 'HR Management' },
  { key: 'EXPENSE_CLAIMS', label: 'Expense Claims & Advances', group: 'HR Management' },
  { key: 'PERFORMANCE_KPI', label: 'Performance & KPI', group: 'HR Management' },
  { key: 'EMPLOYEE_EXIT', label: 'Employee Exit Management', group: 'HR Management' },

  // Client Management
  { key: 'CLIENT_DASHBOARD', label: 'Client Dashboard', group: 'Client Management' },
  { key: 'CLIENTS_MASTER', label: 'Clients Master', group: 'Client Management' },
  { key: 'ENQUIRIES', label: 'Enquiries', group: 'Client Management' },
  { key: 'FOLLOWUPS_COMMUNICATION', label: 'Follow-ups & Communication', group: 'Client Management' },
  { key: 'CLIENT_PROJECTS', label: 'Client Projects', group: 'Client Management' },
  { key: 'CLIENT_TASKS_MILESTONES', label: 'Tasks & Milestones', group: 'Client Management' },
  { key: 'CLIENT_PAYMENTS', label: 'Client Payments', group: 'Client Management' },
  { key: 'CLIENT_INVOICES', label: 'Invoices', group: 'Client Management' },
  { key: 'ARCHIVED_PROJECTS', label: 'Archived Projects', group: 'Client Management' },
  { key: 'CLIENT_REPORTS', label: 'Client Reports', group: 'Client Management' },

  // Project & Operations
  { key: 'PROJECT_DASHBOARD', label: 'Project Dashboard', group: 'Project & Operations' },
  { key: 'CREATE_PROJECT', label: 'Create Project', group: 'Project & Operations' },
  { key: 'TASK_MANAGEMENT', label: 'Task Management', group: 'Project & Operations' },
  { key: 'PROJECT_TRACKING', label: 'Project Tracking', group: 'Project & Operations' },
  { key: 'PROJECT_MILESTONES', label: 'Project Milestones', group: 'Project & Operations' },
  { key: 'RESOURCE_ALLOCATION', label: 'Resource Allocation', group: 'Project & Operations' },

  // Finance
  { key: 'INVOICING_BILLING', label: 'Invoicing & Billing', group: 'Finance' },
  { key: 'ACCOUNTS_RECEIVABLE', label: 'Accounts Receivable', group: 'Finance' },
  { key: 'EXPENSE_MANAGEMENT', label: 'Expense Management', group: 'Finance' },
  { key: 'FINANCIAL_REPORTS', label: 'Financial Reports', group: 'Finance' },

  // Asset Management
  { key: 'HARDWARE_ASSETS', label: 'Hardware Assets', group: 'Asset Management' },
  { key: 'SOFTWARE_LICENSES', label: 'Software & License Management', group: 'Asset Management' },
  { key: 'ASSET_ASSIGNMENT', label: 'Asset Assignment', group: 'Asset Management' },
  { key: 'MAINTENANCE_WARRANTY', label: 'Maintenance & Warranty', group: 'Asset Management' },

  // Reports
  { key: 'REPORTS_ANALYTICS', label: 'Reports & Analytics', group: 'Reports & Analytics' },

  // Settings
  { key: 'COMPANY_PROFILE', label: 'Company Profile', group: 'Settings' },
  { key: 'USER_MANAGEMENT', label: 'User Management', group: 'Settings' },
  { key: 'ROLES_PERMISSIONS', label: 'Roles & Permissions', group: 'Settings' },
  { key: 'TAX_SETTINGS', label: 'Tax Settings (GST)', group: 'Settings' },
  { key: 'PAYMENT_SETTINGS', label: 'Payment Settings', group: 'Settings' },
  { key: 'NOTIFICATION_SETTINGS', label: 'Notification Settings', group: 'Settings' },
  { key: 'AUDIT_LOGS', label: 'Audit Logs', group: 'Settings' },
] as const;

export const MODULE_KEYS = APP_MODULES.map((m) => m.key);
