import { createClient } from 'npm:@supabase/supabase-js@2';

const corsHeaders = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
}

Deno.serve(async (request: Request) => {
    if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
    if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405);

    const authorization = request.headers.get('Authorization');
    const projectUrl = Deno.env.get('SUPABASE_URL');
    const publishableKeys = JSON.parse(Deno.env.get('SUPABASE_PUBLISHABLE_KEYS') ?? '{}');
    const secretKeys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}');
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? publishableKeys.default;
    const secretKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? secretKeys.default;
    const appUrl = Deno.env.get('APP_URL') ?? 'http://localhost:5173';

    if (!authorization || !projectUrl || !anonKey || !secretKey) {
        return jsonResponse({ error: 'Invitation service is not configured.' }, 500);
    }

    let input: { boardId?: unknown; email?: unknown; role?: unknown };
    try {
        input = await request.json();
    } catch {
        return jsonResponse({ error: 'Invalid request body.' }, 400);
    }

    const boardId = typeof input.boardId === 'string' ? input.boardId : '';
    const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
    const role = input.role;
    if (!boardId || !email || !['employee', 'guest'].includes(String(role))) {
        return jsonResponse({ error: 'A board, valid email, and member role are required.' }, 400);
    }

    const userClient = createClient(projectUrl, anonKey, {
        global: { headers: { Authorization: authorization } },
        auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: authData, error: authError } = await userClient.auth.getUser();
    if (authError || !authData.user) return jsonResponse({ error: 'Sign in again before inviting a user.' }, 401);

    const adminClient = createClient(projectUrl, secretKey, {
        auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: membership, error: membershipError } = await adminClient.from('board_members')
        .select('role').eq('board_id', boardId).eq('user_id', authData.user.id).maybeSingle();
    if (membershipError) return jsonResponse({ error: 'Could not verify board access.' }, 500);
    if (membership?.role !== 'admin') return jsonResponse({ error: 'Only board admins can send invitations.' }, 403);

    const { data: invite, error: inviteError } = await adminClient.from('board_invites')
        .select('role').eq('board_id', boardId).eq('email', email).is('accepted_at', null).maybeSingle();
    if (inviteError) return jsonResponse({ error: 'Could not verify the pending board invitation.' }, 500);
    if (!invite || invite.role !== role) return jsonResponse({ error: 'Save this board invitation before sending its email.' }, 409);

    const redirectTo = `${appUrl.replace(/\/+$/, '')}/`;
    const { error: sendError } = await adminClient.auth.admin.inviteUserByEmail(email, {
        data: { full_name: email.split('@')[0] },
        redirectTo,
    });
    if (sendError) {
        console.error('Supabase could not send board invitation:', sendError.message);
        const message = sendError.message.toLowerCase();
        const detail = message.includes('email address not authorized')
            ? 'Supabase can only email project team addresses until a custom SMTP provider is configured.'
            : message.includes('rate limit') || message.includes('too many')
                ? 'The email rate limit was reached. Try again later or check your SMTP provider limits.'
                : 'Supabase could not send the invitation. Check the Auth logs and SMTP provider settings.';
        return jsonResponse({ error: detail }, 502);
    }

    return jsonResponse({ sent: true });
});
