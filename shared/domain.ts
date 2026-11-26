export const statuses = ['open', 'in_progress', 'resolved', 'closed'] as const;
export const priorities = ['low', 'medium', 'high', 'urgent'] as const;
export const categories = ['technical', 'account', 'billing', 'general'] as const;
export type Status = (typeof statuses)[number];
export type Priority = (typeof priorities)[number];
export type Category = (typeof categories)[number];
export type User = { id: string; name: string; email: string; role: 'user' | 'admin' };
export type Ticket = {
  id: string;
  number: number;
  title: string;
  description: string;
  category: Category;
  priority: Priority;
  status: Status;
  user_id: string;
  owner_name: string;
  owner_email: string;
  version: number;
  created_at: string;
  updated_at: string;
};
export type Comment = {
  id: string;
  body: string;
  author_name: string;
  author_role: 'user' | 'admin';
  created_at: string;
};
export type Activity = {
  id: string;
  type: string;
  actor_name: string;
  metadata: Record<string, string>;
  created_at: string;
};
export type TicketDetail = Ticket & { comments: Comment[]; activities: Activity[] };
export type Stats = {
  total: number;
  open: number;
  in_progress: number;
  resolved: number;
  closed: number;
};
export type TicketPage = { items: Ticket[]; total: number; page: number; pageSize: number };
export const labels: Record<string, string> = {
  open: 'Open',
  in_progress: 'In progress',
  resolved: 'Resolved',
  closed: 'Closed',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  urgent: 'Urgent',
  technical: 'Technical',
  account: 'Account',
  billing: 'Billing',
  general: 'General',
};
