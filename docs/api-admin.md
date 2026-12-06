# API de administração

Todas as rotas de administração vivem sob `/api/admin`. Exigem **sessão, email verificado e papel `admin`**. A regra está no próprio router (`app/domains/admin/router.py`, `dependencies=[Depends(get_current_admin)]`), por isso nenhuma rota nova do `/admin` pode esquecer-se dela.

| Pedido | Resposta |
| --- | --- |
| sem cookie de sessão, ou com sessão inválida, revogada ou de conta inativa | `401` |
| sessão válida, email por verificar | `403` `Please verify your email address to continue.` |
| sessão válida e verificada, papel `user` | `403` `Administrator access is required.` |
| papel `admin` | a rota responde |

O papel lê-se **da base de dados em cada pedido**, não do token. Promover ou despromover uma conta (`make_admin`, ou à mão) vale logo no pedido seguinte, sem a pessoa voltar a entrar.

## `GET /api/admin/me`

Devolve o perfil da conta administradora (`UserRead`: `id`, `name`, `email`, `role`, `is_verified`, ...). O frontend usa-o para decidir se mostra a área de administração: `200` é admin, `403` é utilizador normal, `401` não tem sessão.

## Registo de ações

Tudo o que se muda na área de administração, e o que os comandos da VPS mudam, fica na tabela `admin_audit_log` (`app/domains/admin/audit.py`). Ainda não há rota para o ler: chega com os acessos.

- **Mesma transação.** `record(db, AuditAction.X, actor=..., target_type=..., target_id=..., detail=...)` escreve na sessão da alteração: se esta for desfeita, a entrada vai com ela, e se a entrada não puder ser escrita a ação falha. Um comando da VPS passa `actor=cli_actor_label()` (`cli:<utilizador do servidor>`).
- **Lista fechada de ações** (`AuditAction`). O router do painel é um `AuditedRouter`: uma rota `POST`, `PUT`, `PATCH` ou `DELETE` tem de declarar a sua ação com `openapi_extra=audited(AuditAction.X)`, **senão o servidor nem arranca** (vale também para rotas escondidas do esquema). Dois testes reforçam: percorrem as rotas reais de `/api/admin` e um «canário» garante que o percurso as encontra (o FastAPI não lista num `app.routes` as rotas de um router incluído).
- **Sem dados pessoais.** `detail` leva ids e o que mudou. `check_detail` recusa chaves como `nif`, `email`, `phone`, `address` ou `password`, textos que pareçam um email ou um número de nove dígitos, e valores que não sejam dados simples. Abrir o NIF regista-se com `record_sensitive_read(..., fields=["nif"])` (só o nome do campo), que confirma a transação antes de a rota responder.
- **Só de acrescentar.** Em Postgres um gatilho recusa `UPDATE`, `DELETE` e `TRUNCATE`. `purge_old_entries` (entradas com mais de 730 dias, corre no `users.cleanup`) levanta a recusa só nessa transação e **só para entradas com mais de um ano**: quem consiga correr SQL com o papel da aplicação pode ligar a bandeira, mas não apaga o que aconteceu recentemente. Quem for dono da base de dados pode apagar o gatilho ou a tabela: o registo protege de erros e de código que só chega aos dados pelo papel da aplicação, não de quem administra a base de dados.
- **Quem fez.** Uma entrada é de uma conta (`user:<id>`) ou de um comando (`cli:<utilizador do servidor>`); uma restrição na tabela impede misturar. Num comando, o utilizador do servidor é partilhado, por isso **não diz qual das pessoas** o correu: os comandos que mudem acessos ou dinheiro devem receber o nome de quem os corre.
- **Contas com histórico não se apagam** (`ON DELETE RESTRICT`): apagar uma conta com entradas falha em vez de reescrever o registo.
- **Nos testes**, a limpeza da base (`db_session`) usa a mesma porta da purga; os testes do gatilho instalam o SQL da própria migration.

## Acrescentar uma rota

Regista-a no `router` de `app/domains/admin/router.py`; a dependência já está lá e não se repete nas rotas. O teste `tests/test_admin_access.py` percorre todas as rotas `/api/admin` do esquema OpenAPI e exige `401` para anónimos e `403` para um utilizador normal, por isso uma rota com o prefixo `/api/admin` que fique sem a verificação falha o CI.
