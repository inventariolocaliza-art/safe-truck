// Supabase Edge Function: admin-users
// Cria ou convida usuários usando SUPABASE_SERVICE_ROLE_KEY no servidor,
// após validar JWT e permissão RBAC (settings:create) na empresa de destino.
// Deploy: supabase functions deploy admin-users

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

interface CreateUserPayload {
  email: string;
  fullName: string;
  password: string;
  companyId: string;
  roleId: string;
  departmentId?: string | null;
  expenseMonthlyLimit?: number;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return new Response(JSON.stringify({ error: 'Token de autenticação ausente.' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

    // Cliente autenticado como chamador para validar identidade e permissão RBAC
    const callerClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const {
      data: { user: caller },
      error: callerError,
    } = await callerClient.auth.getUser();

    if (callerError || !caller) {
      return new Response(JSON.stringify({ error: 'Sessão inválida.' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const payload = (await req.json()) as CreateUserPayload;
    if (!payload.email || !payload.fullName || !payload.password || !payload.companyId || !payload.roleId) {
      return new Response(JSON.stringify({ error: 'Dados obrigatórios incompletos.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { data: allowed, error: permError } = await callerClient.rpc('has_company_permission', {
      p_company_id: payload.companyId,
      p_module: 'settings',
      p_action: 'create',
    });

    if (permError || !allowed) {
      return new Response(JSON.stringify({ error: 'Sem permissão para cadastrar usuários nesta empresa.' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Cliente administrativo (somente servidor)
    const adminClient = createClient(supabaseUrl, serviceRoleKey);

    const { data: created, error: createError } = await adminClient.auth.admin.createUser({
      email: payload.email.trim().toLowerCase(),
      password: payload.password,
      email_confirm: true,
      user_metadata: { full_name: payload.fullName.trim() },
    });

    if (createError || !created.user) {
      return new Response(JSON.stringify({ error: createError?.message ?? 'Erro ao criar usuário.' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const { error: membershipError } = await adminClient.from('company_memberships').insert({
      user_id: created.user.id,
      company_id: payload.companyId,
      role_id: payload.roleId,
      department_id: payload.departmentId ?? null,
      expense_monthly_limit: payload.expenseMonthlyLimit ?? 0,
      is_active: true,
    });

    if (membershipError) {
      return new Response(JSON.stringify({ error: membershipError.message }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    return new Response(
      JSON.stringify({ userId: created.user.id, email: created.user.email }),
      {
        status: 200,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      },
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'Erro interno.' }),
      {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      },
    );
  }
});
