import { NextRequest } from 'next/server';
import { createAuthClient } from '@/lib/supabase';
import { getSessionUser } from '@/lib/auth';
import { ok, unauthorized, internalError, preflight } from '@/lib/response';

export async function OPTIONS() {
  return preflight();
}

// GET /api/dashboard/stats
export async function GET(request: NextRequest) {
  try {
    const user = await getSessionUser(request);
    if (!user) return unauthorized();

    const supabase = createAuthClient(request);

    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const todayISO = todayStart.toISOString();

    const monthStart = new Date();
    monthStart.setDate(1);
    monthStart.setHours(0, 0, 0, 0);
    const monthISO = monthStart.toISOString();

    // Run all stat queries in parallel
    const [
      totalContactsResult,
      newContactsTodayResult,
      totalConversationsResult,
      unreadMessagesResult,
      activeWorkflowsResult,
      campaignsSentMonthResult,
      messagesSentTodayResult,
      messagesReceivedTodayResult,
    ] = await Promise.all([
      // Total contacts
      supabase
        .from('contacts')
        .select('id', { count: 'exact', head: true })
        .eq('owner_id', user.id),

      // New contacts today
      supabase
        .from('contacts')
        .select('id', { count: 'exact', head: true })
        .eq('owner_id', user.id)
        .gte('created_at', todayISO),

      // Total conversations
      supabase
        .from('conversations')
        .select('id', { count: 'exact', head: true })
        .eq('owner_id', user.id),

      // Unread messages (sum of unread_count across conversations)
      supabase
        .from('conversations')
        .select('unread_count')
        .eq('owner_id', user.id)
        .gt('unread_count', 0),

      // Active workflows
      supabase
        .from('workflows')
        .select('id', { count: 'exact', head: true })
        .eq('owner_id', user.id)
        .eq('status', 'active'),

      // Campaigns sent this month
      supabase
        .from('campaigns')
        .select('id', { count: 'exact', head: true })
        .eq('owner_id', user.id)
        .eq('status', 'sent')
        .gte('sent_at', monthISO),

      // Messages sent today (outbound via owned conversations)
      supabase
        .from('messages')
        .select('id', { count: 'exact', head: true })
        .eq('direction', 'outbound')
        .gte('sent_at', todayISO)
        .in(
          'conversation_id',
          supabase
            .from('conversations')
            .select('id')
            .eq('owner_id', user.id)
        ),

      // Messages received today (inbound)
      supabase
        .from('messages')
        .select('id', { count: 'exact', head: true })
        .eq('direction', 'inbound')
        .gte('sent_at', todayISO)
        .in(
          'conversation_id',
          supabase
            .from('conversations')
            .select('id')
            .eq('owner_id', user.id)
        ),
    ]);

    // Sum unread_count across all conversation rows
    const unreadTotal = (unreadMessagesResult.data ?? []).reduce(
      (sum: number, row: { unread_count: number }) => sum + (row.unread_count ?? 0),
      0
    );

    return ok({
      total_contacts:           totalContactsResult.count ?? 0,
      new_contacts_today:       newContactsTodayResult.count ?? 0,
      total_conversations:      totalConversationsResult.count ?? 0,
      unread_messages:          unreadTotal,
      active_workflows:         activeWorkflowsResult.count ?? 0,
      campaigns_sent_this_month: campaignsSentMonthResult.count ?? 0,
      messages_sent_today:      messagesSentTodayResult.count ?? 0,
      messages_received_today:  messagesReceivedTodayResult.count ?? 0,
    });
  } catch (err) {
    return internalError('GET /api/dashboard/stats', err);
  }
}
