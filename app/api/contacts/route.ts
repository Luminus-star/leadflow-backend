import { NextRequest } from 'next/server';
import { createAuthClient } from '@/lib/supabase';
import { getSessionUser } from '@/lib/auth';
import { CreateContactSchema } from '@/lib/validators/contact';
import {
  created,
  badRequest,
  unauthorized,
  conflict,
  internalError,
  paginated,
  preflight,
} from '@/lib/response';
import { normalizePhone } from '@/lib/twilio';

export async function OPTIONS() {
  return preflight();
}

// GET /api/contacts
// Query params: search, tags (comma-separated), dnd, fico_min, fico_max, page, limit
export async function GET(request: NextRequest) {
  try {
    const user = await getSessionUser(request);
    if (!user) return unauthorized();

    const supabase = createAuthClient(request);
    const { searchParams } = request.nextUrl;

    const search   = searchParams.get('search') ?? '';
    const tagsRaw  = searchParams.get('tags') ?? '';
    const dnd      = searchParams.get('dnd');
    const ficoMin  = searchParams.get('fico_min');
    const ficoMax  = searchParams.get('fico_max');
    const page     = Math.max(1, parseInt(searchParams.get('page') ?? '1', 10));
    const limit    = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') ?? '20', 10)));
    const offset   = (page - 1) * limit;

    let query = supabase
      .from('contacts')
      .select('*', { count: 'exact' })
      .eq('owner_id', user.id)
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (search) {
      // Full-name / phone search using ilike on concatenated column
      query = query.ilike('first_name', `%${search}%`);
      // Use OR via Supabase filter — search first_name, last_name, phone
      query = supabase
        .from('contacts')
        .select('*', { count: 'exact' })
        .eq('owner_id', user.id)
        .or(
          `first_name.ilike.%${search}%,last_name.ilike.%${search}%,phone.ilike.%${search}%`
        )
        .order('created_at', { ascending: false })
        .range(offset, offset + limit - 1);
    }

    if (tagsRaw) {
      const tags = tagsRaw.split(',').map((t) => t.trim()).filter(Boolean);
      if (tags.length > 0) query = query.contains('tags', tags);
    }

    if (dnd !== null) query = query.eq('dnd', dnd === 'true');
    if (ficoMin) query = query.gte('fico_score', parseInt(ficoMin, 10));
    if (ficoMax) query = query.lte('fico_score', parseInt(ficoMax, 10));

    const { data, error, count } = await query;
    if (error) return internalError('GET /api/contacts', error);

    return paginated(data ?? [], count ?? 0, page, limit);
  } catch (err) {
    return internalError('GET /api/contacts', err);
  }
}

// POST /api/contacts
export async function POST(request: NextRequest) {
  try {
    const user = await getSessionUser(request);
    if (!user) return unauthorized();

    const body = await request.json();
    const parsed = CreateContactSchema.safeParse(body);
    if (!parsed.success) return badRequest(parsed.error);

    const input = parsed.data;
    const phone = normalizePhone(input.phone);

    const supabase = createAuthClient(request);

    // Insert contact
    const { data: contact, error: contactError } = await supabase
      .from('contacts')
      .insert({
        owner_id:     user.id,
        first_name:   input.first_name,
        last_name:    input.last_name,
        phone,
        email:        input.email ?? null,
        fico_score:   input.fico_score ?? null,
        loan_type:    input.loan_type ?? null,
        loan_balance: input.loan_balance ?? null,
        tags:         input.tags ?? [],
      })
      .select()
      .single();

    if (contactError) {
      if (contactError.code === '23505') {
        return conflict(`A contact with phone ${phone} already exists`);
      }
      return internalError('POST /api/contacts insert', contactError);
    }

    // Create a matching conversation row
    await supabase.from('conversations').insert({
      contact_id: contact.id,
      owner_id:   user.id,
    });

    return created(contact);
  } catch (err) {
    return internalError('POST /api/contacts', err);
  }
}
