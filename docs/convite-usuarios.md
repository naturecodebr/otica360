# Criar e desativar usuários (a partir da migration 009)

O perfil (organização e papel) vem **somente** do `app_metadata`, que só
administrador ou `service_role` definem. `user_metadata` com
`organization_id`/`role` **não funciona mais**; dele só se aproveita o `name`.

| Campo em `app_metadata` | Valor |
|---|---|
| `organization_id` | UUID de uma linha existente em `organizations` |
| `role` | `admin`, `operator` ou `viewer` (ausente ou inválido vira `operator`; `owner` vira `admin`) |

Sem organização válida o usuário é criado no Auth, mas sem perfil e sem acesso.

## Opção A — Admin API

Rode só em máquina confiável. A chave `service_role` nunca vai para o app,
para o repositório ou para um chat.

```bash
curl -X POST "$SUPABASE_URL/auth/v1/admin/users" \
  -H "apikey: $SUPABASE_SERVICE_ROLE_KEY" \
  -H "Authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "email": "pessoa@exemplo.com",
    "email_confirm": true,
    "app_metadata": { "organization_id": "<UUID-DA-OTICA>", "role": "operator" },
    "user_metadata": { "name": "Nome da Pessoa" }
  }'
```

A pessoa define a senha pelo "Esqueci minha senha".

## Opção B — Painel do Supabase

Crie o usuário em Authentication. Se o formulário não tiver campo de
`app_metadata`, complete no SQL Editor (o perfil é criado no mesmo instante):

```sql
UPDATE auth.users
   SET raw_app_meta_data = raw_app_meta_data
       || '{"organization_id": "<UUID-DA-OTICA>", "role": "operator"}'::jsonb
 WHERE email = 'pessoa@exemplo.com';
```

O convite por e-mail ("Invite user") não aceita `app_metadata`: use o mesmo
`UPDATE` depois de convidar.

## Depois de criado

- O `app_metadata` **não altera um perfil que já existe**. O app não tem tela para
  mudar papel ou status. `active` pode ser alterado no SQL Editor; `role` não: o
  banco só aceita a mudança feita por um `owner` autenticado (API).
- Para desligar alguém: `UPDATE public.profiles SET active = false WHERE email = '...';`
  O acesso ao banco cai na hora, mesmo com a sessão ainda aberta.
- A partir da migration 010, só um `owner` ativa ou desativa outro `owner`, e o
  último `owner` ativo não pode ser desativado, rebaixado nem excluído (inclusive
  pela exclusão do usuário no painel). Crie o substituto antes.
- Pelo app/API, só um `owner` cria outro `owner`. O SQL Editor e o `service_role`
  são a via de emergência para criar o primeiro.
- O primeiro `owner` de uma ótica: crie o usuário **sem** `app_metadata` e insira o
  perfil no SQL Editor (um perfil já criado não pode ser promovido por ali):

```sql
INSERT INTO public.profiles (id, organization_id, name, email, role)
SELECT id, '<UUID-DA-OTICA>', 'Nome', email, 'owner'
  FROM auth.users WHERE email = 'pessoa@exemplo.com';
```
