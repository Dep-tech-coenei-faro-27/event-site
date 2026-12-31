# API de administração

Todas as rotas de administração vivem sob `/api/admin`. Exigem **uma sessão do painel** (entrada própria, ver abaixo), **email verificado e pelo menos um departamento**. O acesso é por departamento (`staff_access`), não pelo campo `role` da conta: ter `role = admin` sem departamento **não abre** o painel.

| Pedido | Resposta |
| --- | --- |
| sem cookie de sessão, ou com sessão inválida, revogada ou de conta inativa | `401` |
| sessão válida, email por verificar | `403` `Please verify your email address to continue.` |
| login normal do site, sem passar pela entrada do painel (token sem a marca de painel) | `401` `{"code": "admin_login_required"}` |
| token do painel com a `iat` a mais de 8 horas (ou sem `iat`) | `401` `{"code": "admin_session_expired"}` |
| sessão válida e verificada, sem nenhum departamento | `403` `Administrator access is required.` |
| com departamento, mas sem a permissão que a rota pede | `403` `You do not have permission for this action.` |
| com a permissão | a rota responde |

Os departamentos são `presidente`, `tech`, `tesoureiro`, `comercial`, `marketing`, `logistica` e `mesa`. As permissões **por omissão estão no código** (`app/domains/admin/permissions.py`, tabela em `painel-admin-permissoes.md` do repositório de contexto): Presidente e Tech têm todas; os outros têm as do seu departamento; quem tem vários departamentos fica com a união. Parte delas muda-se no painel (ver «Permissões por departamento»). Os departamentos e as permissões leem-se **da base de dados em cada pedido**, não do token: dar ou tirar um acesso, ou mudar uma permissão, vale logo no pedido seguinte, sem a pessoa voltar a entrar.

## Sessão de administrador, palavra-passe outra vez e cabeçalhos das escritas

- **Entrada própria do painel.** A pessoa já tem de ter sessão no site (qualquer idade). `GET /api/admin/session` diz `{"eligible", "active"}` (a conta tem departamento; a sessão do painel está ligada e recente) e serve à página de entrada para decidir se mostra o formulário ou «Sem permissão». `POST /api/admin/session` `{"password"}` faz, por esta ordem: sessão do site, limite de tentativas (5 em 15 minutos por conta, `RATE_LIMIT_ADMIN_LOGIN_PER_15_MINUTES`), palavra-passe (`403` `password_incorrect`, no registo como `session.login_failed`) e **só depois** o departamento (`403` `admin_required`, no registo como `session.login_denied`; a ordem impede que um cookie de sessão roubado, sem palavra-passe, descubra se a conta tem acesso). Com sucesso emite um **token novo, de 8 horas, marcado para o painel** (`adm`), faz a palavra-passe contar como confirmada, **revoga o token anterior** (uma cópia dele deixa de servir) e regista `session.login`. Resposta: `{"expires_at", "departments"}`. O mesmo cookie serve o site: enquanto está no painel, a sessão do site também dura 8 horas.
- **O painel recusa qualquer token que não tenha passado pela entrada**, por muito fresco que seja (um login normal, mesmo com «lembrar-me»): `401` `admin_login_required`. A marca vai assinada no token (HS256, algoritmo fixo no servidor): editar o token, assiná-lo com outra chave ou tirar a assinatura dá `401` `Invalid token.`. **A marca não dá direito a nada por si**: os departamentos leem-se da base de dados em cada pedido.
- **Idade da sessão.** O painel só confia num token emitido há menos de 8 horas (`iat`; sem `iat`, ou do futuro, não serve): `401` `admin_session_expired`. Mudar a palavra-passe emite um token normal, **sem a marca**: a pessoa volta a passar pela entrada com a nova palavra-passe.
- **Palavra-passe outra vez.** `POST /api/admin/reauth` `{"password"}` desbloqueia as ações sensíveis **durante 5 minutos, só nessa sessão** (fica ligada ao `jti` do token em `admin_reauth`; outro navegador ou um cookie roubado não a herdam, um novo login começa sem ela, e o logout apaga-a). Resposta: `{"valid_until", "valid_for_seconds"}`. Limite: **5 tentativas em 15 minutos por conta** (`RATE_LIMIT_ADMIN_REAUTH_PER_15_MINUTES`; contam todas, certas ou erradas, e passado o limite nem a palavra-passe certa funciona: `429` com `Retry-After`). Uma palavra-passe errada dá `403` `password_incorrect` e fica no registo de ações como `session.reauth_failed` (sem a palavra-passe). `GET /me` devolve `password_confirmed_until` (ou `null`) para o frontend saber se tem de pedir.
- **Rotas sensíveis** declaram `Depends(require_recent_password)` **depois** de `require(...)` (quem não tem a permissão não é convidado a escrever uma palavra-passe que não lhe serviria); sem confirmação recente respondem `403` `reauth_required`. Hoje: dar e tirar acessos e as definições `sensitive`. Reembolsos, mudança de preços e exportações usam o mesmo mecanismo quando chegarem.
- **Origem e cabeçalho nas escritas.** Todo o pedido que não seja `GET`/`HEAD`/`OPTIONS` sob `/api/admin` (a entrada incluída) tem de trazer um `Origin` conhecido (`FRONTEND_URL` ou um dos `CORS_ALLOW_ORIGINS`, **igual em desenvolvimento e produção**: num computador de desenvolvimento lista-se a origem exata, por exemplo `CORS_ALLOW_ORIGINS=https://192.168.1.20:5273`, em vez de haver uma exceção no código). **Em produção, `FRONTEND_URL` tem de ser exatamente a origem do site** (`https://` + domínio, com ou sem `www` como o browser o mostra): se não for, todas as escritas do painel dão `403` e `X-Admin-Request: 1`; senão `403` `origin_not_allowed` ou `admin_header_missing`. O `SameSite=Lax` sozinho não pára um pedido vindo de outro subdomínio do mesmo site; o cabeçalho obriga qualquer outra origem a um pedido CORS prévio, que só as nossas passam. O `AdminRouter` junta esta verificação a **todas** as rotas, e `routes_without_write_guard` (testado) apanha qualquer uma que a falte. Nenhum `GET` do painel tem efeitos. O frontend põe o cabeçalho em todos os pedidos de escrita ao painel.

## `GET /api/admin/me`

Perfil da conta (`id`, `name`, `email`, `role`, `is_verified`, `student_verification_status`, `phone`) mais `departments` (lista), `permissions` (lista de chaves, p. ex. `access.manage`) e `password_confirmed_until`. O frontend usa-o para decidir o que mostra: `200` tem departamento, `403` é utilizador normal, `401` não tem sessão. Quem decide é sempre o servidor, em cada rota.

## Acessos (permissão `access.manage`, só Presidente e Tech)

- `GET /api/admin/access?include_revoked=false`: quem tem que departamento (com o histórico se `include_revoked=true`). Cada linha traz `granted_by_name` e `revoked_by_name` (nulos quando foi a migração ou o comando da VPS).
- `POST /api/admin/access/search` `{"q": "..."}`: procura a conta a quem dar acesso (a partir de 1 caractere, porque o ecrã pesquisa à medida que se escreve; no máximo 10 resultados, **120 pesquisas por minuto por conta**, `RATE_LIMIT_ADMIN_SEARCH_PER_MINUTE`, depois `429`). Sem `=` nem `:` o texto inteiro é uma frase que tem de estar no nome ou no email; com `nome=` ou `email=` (e nenhum outro campo: `422 query_field_unknown`, para ninguém escolher uma conta por outra coisa) vale o mesmo que nas outras pesquisas: várias condições, todas têm de bater, e um campo ainda sem valor não encontra ninguém. É um `POST` para que o que se escreve vá no corpo e não no URL (os logs de acesso guardam URLs).
- `POST /api/admin/access` `{"user_id", "department"}`: dá um departamento (`201`). **Pede a palavra-passe outra vez.**
- `POST /api/admin/access/{id}/revoke` `{"reason"}`: tira-o. **Pede a palavra-passe outra vez.** O motivo tem até 200 caracteres e **sem dados pessoais** (vai para o registo de ações).

Os erros vêm como `detail: {"code", "message"}`:

| Código | Estado | Quando |
| --- | --- | --- |
| `own_access` | `403` | alguém tenta mudar o próprio acesso |
| `permission_lost` | `403` | quem faz o pedido perdeu o acesso enquanto o pedido esperava |
| `user_not_found`, `access_not_found` | `404` | não existe |
| `user_not_eligible` | `422` | a conta não está verificada e ativa |
| `reason_invalid` | `422` | motivo vazio, longo ou com dados pessoais |
| `query_too_short` | `422` | a pesquisa está vazia |
| `already_has_access` | `409` | a pessoa já tem esse departamento |
| `already_revoked` | `409` | o acesso já tinha sido tirado |
| `last_full_access` | `409` | tirar deixaria o painel sem ninguém com Presidente ou Tech |

Cada dar ou tirar fica no registo de ações e **gera emails** (`access_changed`): para a pessoa e para todos os que têm acesso total (sem repetir endereços), sem o motivo nem endereços de terceiros. Se a fila de emails falhar, a alteração mantém-se (o registo de ações não).

Duas pessoas que se tiram o acesso uma à outra ao mesmo tempo não deixam o painel vazio: as alterações a acessos totais fazem-se com a tabela trancada (`FOR UPDATE`) e quem pede volta a ser verificado depois de esperar.

**Pela VPS**, `python -m app.domains.admin.access_cli grant|revoke|list` (obriga a `--operator NOME`); ver `deploy.md`.

## Permissões por departamento (permissão `access.manage`, só Presidente e Tech)

O ecrã mostra **linhas** (um assunto cada) com uma ou duas **caixas**; uma caixa inclui as anteriores («Alterar» inclui «Ver»), por isso o que um departamento tem numa linha é um número, o **nível**. Que permissões dá cada caixa está em `EDITABLE` (`permissions.py`). **Não se mudam no painel** (`FIXED` e o que não está em linha nenhuma): acessos, registo de ações, estado do sistema, mudar preços, abrir e fechar a venda, aprovar emails à lista, pagamentos, reembolsos, cancelar bilhetes, NIF e morada, exportações de faturação e refeições. O Presidente e o Tech têm sempre tudo.

- `GET /api/admin/permissions`: `{"levels": {"<departamento>": {"<linha>": nível}}}` para os cinco departamentos, com as linhas fixas incluídas, e `"soon": ["<linha>", …]`: as linhas que o painel ainda não usa (o «em breve» do ecrã). Calcula-se das rotas e das definições que existem, por isso uma rota ou definição nova com a permissão tira a etiqueta sozinha.
- `PUT /api/admin/permissions` `{"changes": [{"department", "item", "was", "level"}]}`: grava **tudo ou nada** e devolve o estado novo. **Pede a palavra-passe outra vez.** `was` é o nível que se via ao marcar: se entretanto mudou, `409 permissions_changed`.

| Código | Estado | Quando |
| --- | --- | --- |
| `permission_fixed` | `422` | linha fixa, ou Presidente ou Tech |
| `permission_unknown` | `422` | linha ou caixa que não existe |
| `permission_repeated` | `422` | a mesma linha duas vezes no pedido |
| `permissions_changed` | `409` | alguém gravou entretanto |
| `permission_lost` | `403` | quem faz o pedido perdeu o acesso enquanto esperava |

A tabela `department_permissions` guarda **só o que difere do código**: vazia, é o comportamento por omissão, e voltar ao valor por omissão apaga a linha. Uma linha na base de dados para um assunto fixo ou desconhecido é ignorada. Cada departamento alterado fica no registo de ações (`access.permissions`, com o antes e o depois de cada linha). Cada gravação que muda alguma coisa **gera um email** (`permissions_changed`) para todos os que têm Presidente ou Tech ativo (incluindo quem gravou), com o que mudou por departamento e quem mudou; é posto na fila na mesma transação da gravação. Para voltar tudo ao código em caso de emergência: apagar as linhas da tabela.

## Respostas não guardadas em cache

As respostas de `/api/admin` e de `/api/auth` levam `Cache-Control: no-store`: nada de dados pessoais fica na cache do browser nem de um proxy.

## Definições (`site_settings`)

Valores que a equipa muda no painel em vez de na VPS (limites, datas, interruptores). A **lista é fechada, em código** (`SETTINGS` em `app/domains/admin/site_settings.py`): cada chave diz o tipo (número inteiro com mínimo e máximo, sim/não, data, ou uma de poucas palavras), a permissão que a lê, a que a muda, a variável de ambiente de onde vem por omissão e se tem efeito imediato. Uma chave que não está na lista não se lê, não se escreve e não se guarda. **O modo dos pagamentos, as chaves do Stripe e qualquer segredo nunca são definições.** Cada definição entra no PR da funcionalidade que a usa (uma definição que ninguém lê seria só um campo que não faz nada). Hoje: as datas do Call for Papers.

- **Ordem de leitura** (`get_setting(db, chave)`): a linha na base de dados, depois a variável de ambiente, depois o valor por omissão. Apagar a linha (`DELETE`) devolve o comportamento anterior, por isso um valor errado nunca é um beco sem saída.
- **Cache de 10 segundos** por processo (a escrita limpa a cache de quem escreve); as chaves `immediate` leem a base de dados sempre. O painel mostra sempre o valor guardado, nunca o da cache.
- `GET /api/admin/settings`: as definições que a pessoa pode ler. `GET /api/admin/settings/{chave}`: uma. Cada uma traz `value`, `source` (`database`, `environment` ou `default`), `fallback`, limites, `can_write`, `updated_at` e `updated_by_user_id`.
- `PUT /api/admin/settings/{chave}` `{"value": ...}` e `DELETE /api/admin/settings/{chave}` (repor): exigem a permissão de escrita **da chave** (um `403` `You do not have permission for this setting.` para quem só lê). Cada alteração escreve uma entrada `settings.update` com o valor antigo e o novo (só valores simples: números, sim/não, datas escritas com `T` e `Z`, ou as palavras da lista; nunca texto livre). Repetir o valor já guardado não muda nem regista nada.
- **Valores estritos**: um número não aceita `true`, `1.5` nem texto; as datas levam fuso horário e guardam-se em UTC até ao segundo; só uma definição `nullable` aceita `null`.
- Erros: `404` `unknown_setting`, `422` `invalid_value`, `403` `reauth_required` (as definições `sensitive` pedem a palavra-passe outra vez).
- Duas pessoas a criar a mesma chave ao mesmo tempo deixam uma só linha (savepoint e bloqueio da linha; testado em Postgres).

### Datas do Call for Papers

As datas que a página `/call-for-papers` mostra. Ler e mudar pede `content.cfp` (Mesa do evento, Marketing, Presidente, Tech). A página lê-as em `GET /api/cfp/dates`, público e sem sessão, por isso uma alteração aparece sem deploy (no máximo uns 10 segundos depois, por causa da cache).

| Chave | O que é | Por omissão |
|---|---|---|
| `cfp_opens_at` | Abertura das submissões | 2027-01-01 00:00 |
| `cfp_closes_at` | Prazo das submissões (inclusive) | 2027-01-31 23:59:59 |
| `cfp_notification_at` | Resposta aos autores | por decidir |
| `cfp_camera_ready_at` | Versão final (camera-ready) | por decidir |
| `cfp_registration_at` | Inscrição dos autores | por decidir |

A abertura e o prazo existem sempre; as outras três aceitam `null` (a página diz «To be announced»). A página mostra só o dia, na hora de Lisboa: no verão, escreve a data com `+01:00`. As datas definidas têm de vir por esta ordem: abertura, prazo, resposta aos autores, versão final (a inscrição dos autores fica de fora). Uma alteração ou reposição que a parta é recusada com `422` `dates_out_of_order`, mesmo que duas pessoas guardem datas diferentes ao mesmo tempo. O prazo do site só liga e desliga o botão; **o prazo que conta é o do Microsoft CMT, muda-se nos dois sítios**.

No painel muda-se em `/admin/call-for-papers`. Sem o ecrã, depois de entrar em `/admin`, na consola do browser:

```js
await fetch('/api/admin/settings/cfp_closes_at', {
  method: 'PUT',
  headers: { 'Content-Type': 'application/json', 'X-Admin-Request': '1' },
  body: JSON.stringify({ value: '2027-02-14T23:59:59Z' }),
}).then((r) => r.json());
```

Para voltar à data por omissão, o mesmo endereço com `method: 'DELETE'` (sem `body`).

Se `GET /api/cfp/dates` falhar, a página não mostra datas por omissão: diz que estão por confirmar e o botão de submeter fica desligado.

### Camisolas (`shirts.read`)

`GET /api/admin/shirts` responde com `{"sizes", "missing"}`: `sizes` diz quantas camisolas há de cada tamanho (todos, mesmo a zero); `missing` tem quem tem bilhete com camisola e ainda não disse o tamanho (`user_id`, `name`, `tier`), por nome. Contam os bilhetes pagos de estudante. A aba `/admin/logistica` mostra os dois e copia a encomenda em texto, sem nomes.

A data até quando se muda o tamanho é a definição `shirt_size_change_until` (inclusive). Ler pede `shirts.read` (Logística, Mesa do evento, Presidente, Tech); mudar pede `shirts.manage` (Logística, Presidente, Tech). Sem valor no painel vale `SHIRT_SIZE_CHANGE_UNTIL`.

### Refeições: data limite das restrições alimentares

| Chave | O que é | Por omissão |
|---|---|---|
| `dietary_closes_at` | Até quando quem tem refeições no bilhete indica ou muda restrições (inclusive) | 2027-03-18 23:59:59 |

Ler pede `meals.read` (Logística, Mesa do evento, Presidente, Tech); mudar pede `meals.manage` (Logística, Presidente, Tech). No painel muda-se em `/admin/refeicoes`. Só aceita datas até ao último dia do evento. No painel, as restrições aparecem na ficha da pessoa (`GET /api/admin/people/{id}`, campo `dietary` do bilhete pago com refeições; a quem não tem `meals.read` o campo vem `null`) e na lista abaixo. Cada pessoa vê e apaga as suas (`GET`/`PUT`/`DELETE /api/users/me/dietary`, em `api-auth.md`).

### Refeições: quem tem restrições (`meals.read`)

`GET /api/admin/meals` responde com `{"with_meals", "people"}`: `with_meals` conta quem tem um bilhete pago com refeições; `people` tem só quem indicou alguma coisa (`user_id`, `name`, `dietary`), por nome. A aba `/admin/refeicoes` mostra a lista e um resumo sem nomes, feito no browser, para copiar e enviar a quem prepara as refeições. Não há exportação com nomes.

### Comissão do Call for Papers

A lista da aba «Committee». Fica na tabela `cfp_committee_members` e é pública: só tem o que a página mostra (`name`, `affiliation`, `role`, `section`). Gerir pede `content.cfp`.

- `GET /api/cfp/committee`: pública, sem sessão, já pela ordem da página (em cada grupo, primeiro quem tem função, depois por nome).
- `GET /api/admin/cfp/committee`: a mesma lista, com `id` e `updated_at`.
- `POST /api/admin/cfp/committee`, `PUT /api/admin/cfp/committee/{id}` com `{"name", "affiliation", "role", "section"}`; `section` é `organizing` ou `program`, `role` pode ser `null`. `DELETE /api/admin/cfp/committee/{id}`.
- Recusas: `409` `member_exists` (o mesmo nome no mesmo grupo), `409` `committee_full` (200 pessoas), `404` `member_not_found`, `422` (campos vazios ou compridos demais).
- Registo de ações: `cfp.committee_add`, `cfp.committee_update`, `cfp.committee_remove`, com o número do registo, o grupo e os campos mudados, **sem o nome**.

## `GET /api/admin/audit` (permissão `audit.read`)

Registo de ações, da mais recente para a mais antiga. Parâmetros: `limit` (1–100), `before_id` (passar o `next_before_id` da página anterior), `action`, `actor_user_id`, `target_type`, `target_id`. Devolve `{"items": [...], "next_before_id"}`; cada item traz `actor_name` (nulo nas entradas de um comando da VPS, em que `actor_label` diz quem) e `target_name` (o nome, quando `target_type` é `user`). Os filtros são ids e nomes de ações, nunca dados pessoais.

## `GET /api/admin/audit/filters` (permissão `audit.read`)

O que os filtros do registo podem oferecer, do registo inteiro e não só da página que se está a ver: `{"actions": [...], "actors": [{"id", "name"}, ...]}`. `actions` são os nomes das ações que têm pelo menos uma entrada (por ordem alfabética); `actors` são as contas que fizeram alguma coisa, por ordem de nome. Um comando da VPS acrescenta a sua ação mas não uma pessoa (não tem conta). Só ids e nomes: nunca emails nem o `actor_label`. O painel usa-o para os menus «Ação» e «Feito por» (`actor_user_id` do `GET /api/admin/audit`).

## `POST /api/admin/audit/search` (permissão `audit.read`)

Pesquisa livre no registo: `{"q": "...", "limit", "before_id", "action", "actor_user_id"}` (`q` de 1 a 100 caracteres, porque o ecrã pesquisa à medida que se escreve; os outros campos como no `GET /audit`, e a resposta tem a mesma forma `{"items", "next_before_id"}`). É um `POST` para que o que se escreve vá no corpo e não no URL. **120 pesquisas por minuto por conta** (`RATE_LIMIT_ADMIN_AUDIT_SEARCH_PER_MINUTE`, depois `429`). Texto sem nada pesquisável (só símbolos) ou com mais de 8 termos dá `422` com `detail.code = "query_invalid"`.

Cada palavra tem de acertar em pelo menos uma coisa da entrada (várias palavras = todas têm de acertar):

- **Data**, se a palavra parecer uma: `2026-12-05`, `5/12/2026`, `5/12` (esse dia em qualquer um dos 3 últimos anos), `12/2026` (o mês). O dia conta-se à hora de Lisboa. Uma palavra com forma de data só procura datas (`31/02` não existe e não acerta em nada).
- **Parte de uma data:** `12` acha dezembro **e** o dia 12 de qualquer mês (e também o número 12 de `target_id` e o texto do `detail`); `2026` acha esse ano; `2026-12` esse mês; e uma data ainda a ser escrita (`05/12/`, `05/12/20`) acha os dias que o ano ainda pode vir a ser. Só contam os últimos 3 anos (o que o registo guarda). Não se procura pela hora do dia.
- **Nome** de quem fez ou de a quem foi feito (sem maiúsculas nem acentos: `tomas` acha `Tomás`). Nunca se procura no email nem no `actor_label` de um comando.
- **Ação**, pelo código (`access.grant`) ou pelas palavras que o ecrã usa (`deu`, `tirou`, `entrou`, `errou`, `nif`…); `comando` ou `vps` acham os comandos da VPS (que não têm conta).
- **Texto dentro do `detail`** (departamento, motivo, nome de uma definição, operador de um comando), sem maiúsculas nem acentos; o departamento também pelo nome que o ecrã mostra (`evento` acha a Mesa do evento).
- **Número** do que a entrada tocou (`target_id`).

**Campos.** Uma palavra pode vir como `campo=valor` (ou `campo:valor`; aspas para frases: `quem="maria silva"`), em português ou em inglês, e procura só nesse sítio. Um campo sem valor ainda (`data=`) é ignorado, para não dar erro a meio da escrita; um valor sem nada aproveitável (`data=abc`, `hora=25`, `data=31/02`) não acerta em nada; um campo que não existe dá `422` com `detail.code = "query_field_unknown"`.

| Campo | Valores |
|---|---|
| `data=` (`date`) | `05-12-2026`, `05/12/2026`, `2026-12-05`, `5/12`, `12/2026`, `2026-12`, `2026`; intervalo com `..` (`05/12/2026..07/12/2026`, `5/12..10/12` em todos os anos do registo, `..05/12/2026`, `05/12/2026..`), a hora de Lisboa |
| `hora=` (`time`) | `12:12` (esse minuto), `12` (a hora inteira), `12:00..13:30` (ou `21:00-21:59`, o `-` também separa), `18..`, `..06`, `23:00..01:00` (passa a meia-noite); hora de Lisboa, com o horário de verão e a hora repetida de outubro |
| `quem=` (`by`, `who`) | contas cujo nome tem o texto, ou `vps`/`comando` para os comandos da VPS |
| `para=` (`to`) | a quem foi feito (nome) ou o número do que foi tocado |
| `acao=` (`action`) | o código da ação ou as palavras do ecrã (`tirou`, `entrou`…) |
| `detalhe=` (`detail`) | o texto do `detail`, incluindo o nome do departamento |

A hora do dia calcula-se na base de dados: em Postgres com `AT TIME ZONE 'Europe/Lisbon'`; o SQLite dos testes usa uma função equivalente registada na ligação (`register_sqlite_functions`, ligada no `conftest`). Um teste compara as duas com as mesmas entradas.

Só se guardam letras, números e `_ - . / @`; o resto é deitado fora antes de chegar ao SQL (`%` desaparece) e o `_` conta como texto, não como curinga. Em SQLite os acentos *dentro do `detail`* não se ignoram (o JSON fica com `\u`); em Postgres, a base de produção, sim. Em Postgres o texto do `detail` procura-se com um padrão que tolera acentos (cerca de 5 vezes mais barato do que dobrar a coluna, medido com 200 mil entradas: de 2,3 s para 0,5 s no pior caso) e cada pesquisa tem **no máximo 4 s** (`statement_timeout` só nessa transação); passado esse tempo responde `503` `search_too_slow` e o ecrã pede menos palavras.

## Comprovativos de estudante (permissão `students.review`: Tesoureiro, Mesa, Presidente e Tech)

`app/domains/admin/student_proofs.py`. As decisões passam pelo mesmo serviço do comando `python -m app.domains.students.review` (`app/domains/students/service.py`), que continua a funcionar; o painel acrescenta quem pode pedir, o registo e as regras de quem está diante de um ecrã.

- `GET /api/admin/students/proofs`: a fila (a mais antiga primeiro). Cada pedido traz o **nome da conta** (o revisor compara-o com o documento), a instituição sugerida e a que o selo diz, se o NIPC é novo, as verificações automáticas (`checks`, só sim/não) e os códigos de motivo (`reasons`, o frontend traduz). Nunca traz email, NIF, NIPC, o caminho nem o hash do ficheiro. `own: true` marca o comprovativo da própria pessoa.
- `GET /api/admin/students/institutions`: as instituições, para escolher a que pertence um NIPC novo.
- `GET /api/admin/students/proofs/{id}/file`: o ficheiro, `inline`, com `Cache-Control: no-store` e `X-Content-Type-Options: nosniff`, o tipo vem do que foi detetado no envio. **Cada abertura fica no registo**, nos dois sítios: evento `viewed` do comprovativo e entrada `data.sensitive_read` (`fields: ["student_proof_file"]`), gravadas antes de responder. `404 file_gone` se o ficheiro já não existe, `409 already_decided` se já foi decidido.
- `POST /api/admin/students/proofs/{id}/approve` `{"institution"?}`: aprova. **Pede a palavra-passe outra vez** (`403 reauth_required`). Com NIPC novo, `institution` é obrigatória (`422 institution_required`, `422 institution_unknown`) e o NIPC fica lembrado para essa instituição (`409 nipc_conflict` se já é de outra); sem NIPC novo é ignorada. `409 file_reused` se o mesmo ficheiro já verificou outra conta.
- `POST /api/admin/students/proofs/{id}/reject` `{"reason_code", "note"?}`: recusa, com o motivo de uma lista (`unreadable`, `name_differs`, `not_current_year`, `not_a_proof_of_enrolment`, `looks_altered`, `other`; só `other` leva texto, ver «Outro motivo»). **Não pede a palavra-passe e não envia nada à pessoa** (decidido a 6/12): o estado dela passa a «recusado» e pode voltar a enviar; o motivo fica só no registo.
- **Ninguém decide nem abre o que é seu** (`403 own_proof`), nem o Presidente nem o Tech. Duas pessoas a decidir o mesmo pedido: a segunda leva `409 already_decided`.
- **Registo, na mesma transação da decisão** (`students.proof_approve` com `institution`; `students.proof_reject` com `reason_code`): se a entrada não se grava, nada fica decidido. O serviço aceita um `audit` opcional só para isto.
- Limite: 60 pedidos por minuto por conta, para a fila, o ficheiro e as decisões juntos (`RATE_LIMIT_ADMIN_STUDENT_PROOFS_PER_MINUTE`, depois `429`).

## Pessoas (permissão `people.search`: Tesoureiro, Logística, Mesa, Presidente e Tech)

`app/domains/admin/people.py`. Só lê, e a Mesa corrige o nome. Limite por conta de staff: `RATE_LIMIT_ADMIN_PEOPLE_PER_MINUTE` (120, a pesquisa é reativa).

- `GET /api/admin/people` (`tier`, `status` = `paid|pending|cancelled|none`, `student`, `before_id`, `limit` 1 a 100): a lista sem texto, da conta mais recente para a mais antiga, paginada por `before_id` (`next_before_id` na resposta). Cada linha traz nome, email, escalão e estado do bilhete (o ativo, ou o último cancelado), estado de estudante, `email_verified` e `is_active`. Nunca telemóvel, NIF nem morada.
- `POST /api/admin/people/search` (`read_only_post`): a pesquisa, com o texto em `q` **no corpo** (como a do Registo; um email num URL acabava nos logs). Tolera acentos, `%` desaparece e `_` não é curinga, no máximo 8 termos e todos têm de bater: uma palavra solta procura na referência de um pagamento e, com `people.contact`, no nome, no email e no telemóvel (um nome que o leitor não pode ver também não se pesquisa). Também aceita **campos**: `ref=`, `data=` (dia em que a conta foi criada), `hora=` e, com `people.contact`, `nome=`, `email=` e `telefone=` (mesmas regras de «Pesquisa por campos», em Pagamentos). Máximo de 4 s em Postgres (`503 search_too_slow`); `422 query_invalid` / `query_field_unknown` / `query_field_not_allowed`.
- `GET /api/admin/people/{id}`: a ficha: conta, bilhetes, estudante (estado e último comprovativo, sem ficheiro), pagamentos (sem NIF nem morada; **só com `payments.read`**, Tesoureiro, Presidente e Tech: sem ela `payments` vem vazio, `payments_hidden: true` e a cronologia não traz `payment_started` nem `payment_confirmed`) e a cronologia (só datas e tipos: `account_created`, `email_verified`, `payment_started`, `payment_confirmed`, `ticket_paid`, `checked_in`, `ticket_cancelled`, `proof_*`; um bilhete cancelado antes de a data se guardar não tem `ticket_cancelled`). Uma conta desativada aparece (`is_active: false`). `404 not_found`.
- `GET /api/admin/people/{id}/billing` (`billing.read`: só o Tesoureiro, Presidente e Tech): o NIF e a morada de faturação. **Cada abertura fica no registo** (`data.sensitive_read`, `fields: ["billing_address", "billing_nif"]`), gravada antes de responder. A ficha não os traz. Limite mais baixo que o resto: `RATE_LIMIT_ADMIN_BILLING_PER_MINUTE` (20 por minuto por conta).
- `PATCH /api/admin/people/{id}` `{"name"}` (`people.fix_name`: Mesa, Presidente e Tech): corrige **só o nome** (`extra=forbid`: qualquer outro campo é `422`; o email nunca se muda daqui). Mesma validação do registo. Exige também `people.contact` (`403 contact_required`): quem não vê o nome não o corrige, senão «não mudou» dizia-lhe se acertou. Sem palavra-passe outra vez e sem email à pessoa. Entrada `people.fix_name` na mesma transação, com `fields: ["name"]` (nunca o nome antigo nem o novo); o mesmo nome outra vez devolve `changed: false` e não deixa entrada.
- `POST /api/admin/people/{id}/resend-verification` e `POST /api/admin/people/{id}/resend-ticket-email` (`people.resend_email`: Mesa, Presidente e Tech): põem na fila de emails outra vez o email de verificação (token novo; `409 already_verified` se a conta já verificou, `409 account_inactive` se está desativada) ou o do bilhete (`409 no_paid_ticket` sem bilhete pago). **O destino é sempre o email da conta** (o pedido não leva corpo) e a resposta é só `{"queued": true}`: nunca o link nem o QR. **Espera de 10 minutos por pessoa e por tipo, seja quem for que peça** (`429 resend_too_soon`, com `Retry-After`): conta-se no registo de ações, não em memória, por isso vale entre contas e depois de um reinício. Além disso, `RATE_LIMIT_ADMIN_RESEND_PER_MINUTE` (10 por minuto por conta de staff). A ficha (`GET /people/{id}`) traz `resend_verification_after` e `resend_ticket_after` (a hora a que cada um volta a poder ser reenviado, ou `null`; só para quem tem `people.resend_email`), para o painel deixar o botão indisponível em vez de dar erro. A pessoa fica bloqueada (`FOR UPDATE`) durante o pedido, para dois cliques ao mesmo tempo não saltarem a espera. Entrada `people.resend_email` com `{"kind": "verification" | "ticket"}` (nunca o endereço, o token ou o link), gravada na mesma transação que o email entra na fila; a chave da fila é própria (`resend-<tipo>:<pessoa>:<entrada>`), porque a do primeiro email do bilhete (`ticket:<id>`) devolveria esse e não enviaria nada.
- Sem `people.contact` o nome, o email e o telemóvel vêm a `null` com `contact_hidden: true`, e email e telemóvel não se pesquisam. Hoje quem pesquisa também tem `people.contact`; a máscara fica pronta para quando isso mudar.

## Pagamentos (permissão `payments.read`: Tesoureiro, Presidente e Tech)

`app/domains/admin/payments.py`. **Só lê**: reembolsar, conferir com o Stripe, disputas, vendas fora do site e relatório de receita vêm depois, cada um no seu PR. Limite por conta de staff: `RATE_LIMIT_ADMIN_PAYMENTS_PER_MINUTE` (120, a pesquisa é reativa). Nenhuma rota escreve na base nem no registo de ações (não há dados fiscais aqui).

- `GET /api/admin/payments` (`status` = `pending|confirmed|refund_due|refunded|closed` (`closed` junta `failed` e `expired`), `tier`, `before_id`, `limit` 1 a 100): a lista sem texto, do pagamento mais recente para o mais antigo, paginada por `before_id` (`next_before_id` na resposta). Cada linha traz referência, `person_id`, `person_name`, modalidade, quantidade, valor em cêntimos, estado, `overdue`, `created_at` e `confirmed_at`. `overdue` é `true` num pagamento `pending` cujo prazo (`expires_at`) já passou (o site resolve-os sozinho; a lista só os põe à vista). Filtro ou página inválidos: `422 invalid_page` ou erro de validação.
- `POST /api/admin/payments/search` (`read_only_post`): a mesma lista com o texto em `q` **no corpo**. Tolera acentos; `%` desaparece e `_` conta como texto, não como curinga; no máximo 8 termos e todos têm de bater. Uma palavra solta procura na referência e, com `people.contact`, no nome e no email da pessoa (um nome que o leitor não pode ver também não se pesquisa). Máximo de 4 s em PostgreSQL (`503 search_too_slow`). Também aceita **campos** (`campo=valor` ou `campo:valor`, aspas para frases, também em inglês, sem maiúsculas nem acentos): ver «Pesquisa por campos» a seguir.

### Pesquisa por campos

Todas as barras de pesquisa do painel (Registo, Pagamentos, Pessoas e Acessos) leem o texto com o mesmo código (`search_terms.py`); cada uma só diz que campos tem. As regras são as do Registo: um campo ainda sem valor (`data=`, a meio da escrita) ignora-se e, se for o único termo, mostra a lista toda; um campo que não existe dá `422 query_field_unknown`; sem negação; um intervalo é `A..B` (`..B` e `A..` com uma ponta aberta).

| Campo (e em inglês) | O que procura | Notas |
| --- | --- | --- |
| `ref=` (`referencia`, `reference`) | parte da referência do pagamento | |
| `nome=` (`name`) | parte do nome da pessoa | só com `people.contact` |
| `email=` | parte do email | só com `people.contact`; o `+` conta |
| `telefone=` (`phone`) | parte do telemóvel, sem contar os espaços | só com `people.contact` |
| `data=` (`date`) | o dia (ou mês, ou ano) em que o pagamento foi **criado**, hora de Lisboa | `05/12/2026`, `05-12-2026`, `2026-12-05`, `12/2026`, `2026`, intervalos `01/12/2026..10/12/2026` |
| `pago=` (`paid`) | o mesmo, mas do dia em que o dinheiro **chegou** | nunca acha um pagamento por pagar |
| `hora=` (`time`) | a hora de criação, hora de Lisboa | `10:30`, `10`, `09:00..11:30`, também atravessa a meia-noite |
| `valor=` (`amount`) | o valor em euros, exatamente ou em intervalo | `50`, `12,50`, `12.5`, `10..50`; mais de 2 casas decimais não é um valor |
| `codigo=` (`code`) | parte do código de desconto, sem maiúsculas | `%` desaparece e `_` é um `_` |

**Permissões.** Um campo que o departamento não vê **não se pode usar**, senão adivinhava-se um email um carácter de cada vez: `nome=`, `email=` e `telefone=` sem `people.contact` dão `422 query_field_not_allowed` (nunca se ignoram em silêncio). O **NIF fica de fora de propósito**: procurar por NIF é abrir dados fiscais, que hoje ficam registados em cada abertura.

- `GET /api/admin/payments/{reference}`: a página de um pagamento: o mesmo que a linha, mais `provider`, `provider_reference` (o identificador no Stripe, para o achar no painel dele), `discount_code`, `expires_at`, `ticket_status` (do bilhete que este pagamento emitiu: `paid`, `pending`, `cancelled`, ou `null`) e `person_linked` (se quem lê pode abrir a ficha, `people.search`). Referência desconhecida ou com mais de 15 caracteres: `404 not_found`.
- `POST /api/admin/payments/{reference}/refund` (`payments.refund`: Tesoureiro, Presidente e Tech; a palavra-passe escrita há menos de 5 minutos, `403 reauth_required` se não): devolve o dinheiro de um pagamento `refund_due` ou `confirmed` pelo Stripe, com o mesmo `refund_payment` da linha de comandos. Corpo `{"reason": "no_seat" | "duplicate" | "site_error" | "other", "note"?}` (só `other` leva texto, ver «Outro motivo»; outro valor ou campo a mais: `422`). Num pagamento `confirmed` o bilhete **deste** pagamento fica cancelado e o lugar livre (um bilhete da mesma pessoa vindo de outro pagamento nunca se toca). Responde `{"reference", "status": "refunded", "amount_cents", "ticket_cancelled", "already_refunded"}`. Erros: `404 not_found`; `403 own_payment` (ninguém reembolsa um pagamento da sua própria conta); `409 nothing_to_refund` (não chegou a ser pago); `409 not_refundable_here` (não é do Stripe ou sem referência no fornecedor: faz-se no painel dele); `502 provider_error` (o Stripe falhou: o pagamento fica como estava e pode repetir-se); `503 payments_off`; `429` (10 por minuto por conta, `RATE_LIMIT_ADMIN_REFUND_PER_MINUTE`). **Registo:** `payments.refund` (`reason`, `amount_cents`, `ticket_cancelled`; alvo = a referência) escrito e gravado **antes** de chamar o Stripe, e `payments.refund_failed` se o Stripe falhar; nunca nome nem email. **Repetir é seguro:** um pagamento já `refunded` responde logo com `already_refunded: true` e sem nova entrada; o Stripe recebe uma chave de idempotência por pagamento (dois pedidos ao mesmo tempo devolvem o dinheiro uma vez); por isso não há `Idempotency-Key` própria.
- `POST /api/admin/payments/{reference}/partial-refund` (`payments.refund` **e** `tickets.cancel`: Tesoureiro, Presidente e Tech; a palavra-passe escrita há menos de 5 minutos): devolve **parte** do dinheiro de um pagamento `confirmed` com bilhete ativo, pelo Stripe, e retira o bilhete (o lugar fica livre; a pessoa pode comprar outra vez). Só por pedido da pessoa, por email. Cabeçalho obrigatório `Idempotency-Key` (um UUID, um por pedido; sem ele ou inválido: `422 idempotency_key_invalid`). Corpo `{"amount_cents", "reason": "cannot_attend" | "personal_or_health" | "other", "note"?, "requested_on": "AAAA-MM-DD"}` (valor maior que zero e **menor** que o pago; o dia do email do pedido; só `other` leva texto, ver «Outro motivo», e não se pede outra vez ao retomar; campo a mais: `422`). Responde `{reference, status, charged_cents, refunded_cents, ticket_cancelled, already_done, resumed}`. Erros: `404 not_found`; `403 own_payment`; `422 invalid_amount`, `request_in_future`, `request_too_late` (o dia do pedido conta até `PARTIAL_REFUND_LAST_REQUEST_DAY`, 28/02/2027 inclusive); `409 not_partially_refundable` (não está confirmado ou não tem bilhete ativo); `409 not_refundable_here`; `409 refund_in_progress` (há outro reembolso a meio neste pagamento, ou o mesmo pedido a meio com outros dados); `409 idempotency_key_reused` (a chave já foi usada noutro pagamento); `502 provider_error` (recusa clara do Stripe: nada saiu, o pedido fica livre); `502 refund_outcome_unknown` (o Stripe pode ter devolvido: o pedido fica a meio e retoma-se com a mesma chave; nunca se marca como falhado); `429` (`RATE_LIMIT_ADMIN_REFUND_PER_MINUTE`).
- **Como o dinheiro nunca sai sem registo:** a linha de `payment_refunds` (`started`) e a entrada `payments.partial_refund` são gravadas **antes** de falar com o Stripe (chave do Stripe `enei-partial-<id>`); só depois, na mesma transação, a linha passa a `done` e o bilhete é retirado. Se o Stripe falha (`502`), a linha passa a `failed`, a chave do pedido fica livre e fica `payments.partial_refund_failed`; se o servidor cai a meio, a linha fica `started` e repetir **com a mesma chave** retoma-a (o Stripe nunca devolve duas vezes: antes de devolver confere que o pagamento ainda não tem reembolsos; numa retoma, se o Stripe já mostra exatamente este reembolso, adota-o sem pedir outro, porque as chaves de idempotência do Stripe só duram 24 horas; se mostra outros valores, recusa). Repetir um pedido já feito responde `already_done: true`, sem nova entrada. `GET /payments/{reference}` traz `refunds` (`kind` `full|partial|registered`, `amount_cents`, `reason`, `requested_on`, `status` `started|done`, `created_at`, `done_at`, `by_name` só com `people.contact`, `resume_key` num parcial a meio). O reembolso total (2.1) também deixa uma linha `full` e recusa com `refund_in_progress` se houver um parcial a meio. A conferência com o Stripe soma o que o painel devolveu: um valor diferente do do Stripe é `refund_not_registered` (problema).
- **Nunca** vêm o NIF, a morada, o telefone, tokens nem QR. O NIF e a morada abrem-se um a um em `GET /api/admin/people/{id}/billing`, com registo. Sem `people.contact`, `person_name` vem `null` e `contact_hidden: true`.

## Exportar pagamentos (permissão `billing.export`: Tesoureiro, Presidente e Tech)

`app/domains/admin/billing_export.py`. Para a faturação: um CSV com o que o Tesoureiro precisa para emitir faturas. É a coisa mais pessoal que o painel entrega de uma vez (nome, email, telefone, morada e NIF de várias pessoas), por isso tem a própria permissão (só quem já tem `billing.read`), pede a palavra-passe outra vez e fica no registo.

- `POST /api/admin/billing/export` com `{"from": "AAAA-MM-DD", "to": "AAAA-MM-DD"}` (os dois dias entram; dia civil de Lisboa). É um `POST` porque grava no registo e devolve um ficheiro; o painel descarrega-o com `adminApi.download`.
- Entram os pagamentos **recebidos** (`confirmed`, `refund_due`, `refunded`) cuja **data de pagamento** (`confirmed_at`, a que fica nas faturas) cai no intervalo, do mais antigo para o mais recente. Os que nunca receberam dinheiro (por pagar, falhados, expirados) não entram.
- Colunas: `referencia, data_pagamento, estado, modalidade, quantidade, valor_eur, codigo_desconto, nome, email, telefone, morada, codigo_postal, localidade, nif, fornecedor, reembolsado_eur`. `reembolsado_eur` é o que o painel já devolveu (reembolsos feitos, não os a meio; vazio se nada); um pagamento com o bilhete retirado e só parte devolvida diz `estado` = «Reembolsado em parte» (não «Reembolsado»), para a fatura não ser creditada por inteiro. Separador `;`, fim de linha `\r\n`, UTF-8 com BOM (o Excel português abre-o bem). Valores em euros com vírgula; célula que começa por `=`, `+`, `-`, `@` ou tabulação leva uma plica à frente (sem fórmulas).
- Resposta: `200 text/csv` em *streaming*, `Content-Disposition: attachment; filename="pagamentos-DE_ATE.csv"`, `Cache-Control: no-store` e `X-Rows` (quantas linhas de dados).
- Erros: `422 range_invalid` (de depois de até), `422 range_too_long` (mais de 366 dias), `422 too_many_rows` (mais de 10 000 pagamentos), `404 nothing_to_export`; `403 reauth_required` sem palavra-passe nos últimos 5 minutos. Limite: `RATE_LIMIT_ADMIN_BILLING_EXPORT_PER_HOUR` (5 por hora por conta).
- Registo: `billing.export`, `target_type=billing_export`, `target_id="DE..ATE"`, `detail={from, to, rows}` (nunca os dados exportados). Grava-se **antes** de o ficheiro seguir.

## Retirar o bilhete de um pagamento (permissão `tickets.cancel`: Tesoureiro, Presidente e Tech)

`app/domains/admin/cancel_ticket.py`. É a versão do painel do comando `python -m app.domains.payments.cancel_ticket`: para quando o dinheiro **não** se devolve ou já foi tratado fora do site (um reembolso parcial feito à mão no Stripe, uma disputa perdida, um pagamento que o Stripe nunca recebeu). **Nunca fala com o Stripe** e funciona mesmo com os pagamentos desligados.

- `POST /api/admin/payments/{reference}/sync` (`payments.reconcile`: Tesoureiro, Presidente e Tech; palavra-passe escrita há menos de 5 minutos; `RATE_LIMIT_ADMIN_SYNC_PER_MINUTE` = 10 por minuto e por conta): para um pagamento do Stripe que o site **não conta** (`pending`, `failed` ou `expired`) mas que o Stripe recebeu (o webhook nunca chegou, ou a pessoa pagou depois de o site desistir). Código em `app/domains/admin/sync_payment.py`. Pergunta ao Stripe por **este** pagamento (se o site nunca guardou o id, procura-o pela referência) e, **só se** o Stripe diz «pago», o valor e a moeda são os cobrados e **nada foi devolvido**, corre o mesmo `confirm_transaction` do webhook: emite o bilhete (e põe o email na fila) ou, se a pessoa já tem outro bilhete ou a modalidade esgotou entretanto, deixa o pagamento `refund_due` (devolve-se com «Reembolsar»). Nunca mexe em dinheiro. Sem corpo. Responde `{reference, outcome, status, stripe_status, ticket_issued}` com `outcome` = `synced`, `refund_due`, `already_counted` (o site já conta o pagamento: nada se pergunta ao Stripe nem se regista), `not_paid_at_stripe` ou `not_found_at_stripe` (nada muda). Erros: `404 not_found`; `403 own_payment`; `409 not_syncable_here` (não é do Stripe); `409 amount_differs` (valor ou moeda diferentes: não se conta); `409 refunded_at_stripe` (o Stripe já devolveu dinheiro: nunca se compra um bilhete com dinheiro devolvido); `502 stripe_read_failed` (nada fica guardado); `503 payments_off`; `429`. **Registo:** `payments.sync` (`from_status`, `amount_cents`; alvo = a referência) gravado **antes** de o pagamento mudar, só quando o Stripe confirmou o pagamento (as perguntas sem efeito não deixam entrada). Repetir é seguro: já contado responde `already_counted`; duas confirmações ao mesmo tempo (webhook e clique) emitem um só bilhete.
- **«Outro motivo»** (recusar um comprovativo, reembolsar, reembolsar em parte e retirar um bilhete): com `other`, `note` é obrigatório (até 200 caracteres; `422 note_required`); não aceita emails, telemóveis nem NIF (`422 note_invalid`; nomes não são detetados, o ecrã pede para não os escrever); um texto de emojis que não caiba no registo dá `422 note_too_long`; com um motivo da lista não se envia (`422 note_unexpected`). O texto fica só no registo de ações (`detail.note`).
- `POST /api/admin/payments/{reference}/cancel-ticket {reason, note?}` (palavra-passe outra vez; `RATE_LIMIT_ADMIN_TICKET_CANCEL_PER_MINUTE` = 10 por minuto e por conta): cancela o bilhete **deste** pagamento, liberta o lugar e põe o pagamento em `refunded` (deixa de ser uma venda válida); a pessoa pode comprar outra vez. Responde `{reference, status, already_cancelled}`.
- `reason` é de uma lista: `partial_refund_by_hand`, `dispute_lost`, `not_at_stripe`, `other` (outro valor ou um campo a mais: `422`); só `other` leva texto (`note`, ver «Outro motivo»).
- Só pagamentos `confirmed` com bilhete ativo; outro estado: `409 no_ticket_to_cancel`. Repetir é seguro: um bilhete já cancelado responde `already_cancelled: true` sem entrada nova. Pagamento desconhecido ou com referência de mais de 15 caracteres: `404 not_found`. **Ninguém retira o bilhete de um pagamento da própria conta** (`403 own_payment`).
- Regista `tickets.cancel` (`target_type` `payment`, `target_id` a referência, `detail` só `reason`, e `note` com `other`) na **mesma transação** que o cancelamento: ou fica tudo, ou nada.

## Conferir com o Stripe (permissão `payments.reconcile`: Tesoureiro, Presidente e Tech)

`app/domains/admin/reconcile.py`. A lógica de comparação é a de `app/domains/payments/reconcile.py` (a mesma que o comando `python -m app.domains.payments.reconcile` corre na VPS; cada linha com problema traz agora um `kind` estável, de que o ecrã faz a frase). **Só lê**: não muda nada no Stripe nem nos pagamentos do site. Ignora os pagamentos que não são do Stripe (`manual`, `courtesy`) e os de outros produtos da mesma conta do Stripe.

- `POST /api/admin/payments/reconcile` (palavra-passe outra vez, `RATE_LIMIT_ADMIN_RECONCILE_PER_HOUR` = 3 por hora e por conta): lê todas as páginas de PaymentIntents do Stripe (síncrono, com o tempo limite de `MBWAY_TIMEOUT_SECONDS` em cada pedido), compara com os pagamentos do site e guarda o resultado (`reconcile_runs`). Devolve o resultado guardado. Stripe sem resposta: `502 stripe_read_failed` e **nada** fica guardado nem registado; sem Stripe neste ambiente (`PAYMENTS_MODE` diferente de `live` ou sem chave): `503 stripe_not_configured`. Regista `payments.reconcile` (só `problems` e `infos`).
- `GET /api/admin/payments/reconcile/latest`: o último resultado guardado e as conferências anteriores (só `id`, `ran_at`, `ran_by` e contagens, até 10). **Nunca chama o Stripe**: abrir o ecrã não gasta chamadas. `latest: null` enquanto ninguém conferiu.
- Cada resultado traz `totals` (pagamentos e cêntimos de cada lado, reembolsado, e os de outros produtos que ficaram de fora), as contagens `problems` e `infos` (completas) e `findings`: só os problemas e a informação, problemas primeiro, no máximo 500 (`findings_left_out` diz quantos não couberam). Cada `finding` tem `level` (`problem`/`info`), `kind`, `recent` (pagamento muito recente: o webhook ainda pode vir a caminho, por isso é `info`), a referência, o `pi_…` e os estados e valores de cada lado. **Nunca** nome, email, telefone nem NIF: o ecrã lê isto sem `people.contact`.
- Os `kind` são: `not_counted` (o Stripe recebeu e o site não contou), `amount_differs`, `not_at_stripe` (o site conta e o Stripe não tem), `unknown_to_site`, `refunded_ticket_valid`, `refund_done_still_due`, `refund_not_registered` (o Stripe devolveu um valor diferente do que o painel registou), `disputed` (chargeback), e, só informação, `partial_refund_ticket_valid`, `ticket_cancelled_partial` e `waiting_refund`. Um `kind` novo no servidor aparece no ecrã com uma frase genérica até o frontend o aprender.

## Ficheiros públicos (permissão `content.files`: só Presidente e Tech)

`app/domains/admin/files.py` (o painel) e `app/domains/admin/public_files.py` (o endereço público). PDFs que têm um endereço próprio na raiz do site (`/brochura.pdf`), enviados pelo painel. A brochura e o guia de parceiros também (a migração `d6a1e4f9c837` importa-os de `backend/alembic/data/`): já não estão na imagem do frontend e geram-se como os outros. Ficam **na base de dados** (tabela `public_files`, bytes em `data`, que nunca vai nas listas): não precisam de volume nem de mexer na VPS. Só PDF (tem de começar por `%PDF-`), no máximo `PUBLIC_FILE_MAX_BYTES` (25 MB). Limite por conta de staff: `RATE_LIMIT_ADMIN_FILES_PER_MINUTE` (10).

- `GET /api/admin/files`: `{items: [{name, folder, url_path, size_bytes, created_at, updated_at, by_name}], max_bytes, reserved_folders}`: primeiro a raiz e depois cada pasta, por ordem de nome. `name` é o nome **sem** `.pdf` e com a pasta à frente se a tiver (`brochura` → `url_path: "/brochura.pdf"`; `documentos/guia` → `/documentos/guia.pdf`, `folder: "documentos"`). `reserved_folders` são as pastas que o site já usa (`RESERVED_FOLDERS`: páginas, `api`, `media`, `assets`); um teste compara a lista com as rotas do frontend, o nginx e as pastas de `frontend/public`.
- `POST /api/admin/files` (multipart: `name` e `file`): `201 {file, unchanged: false}`. O nome escolhe-se aqui (o frontend sugere-o a partir do ficheiro): minúsculas sem acentos, números e hífenes, 1 a 60 caracteres, sem hífen no princípio nem no fim (`422 invalid_name`). `409 name_taken` se já existe (para mudar um existente usa-se o `PUT`), `415 not_a_pdf`, `422 empty_file`, `413 file_too_large`. **Pede a palavra-passe outra vez.** Ação do registo: `files.upload` (`name`, `size_bytes`; nunca o conteúdo). **Pastas (uma só, escolhida no nome):** `documentos/guia` fica em `/documentos/guia.pdf`; uma pasta que o site já usa (`reserved_folders`) é `422 reserved_folder`; mais de uma pasta, partes vazias ou o nome inteiro (pasta, barra e ficheiro) acima de 64 caracteres é `422 invalid_name`. Uma pasta existe enquanto tiver ficheiros (não há tabela de pastas).
- `PUT /api/admin/files/{name}` (multipart: `new_name` e/ou `file`, pelo menos um): edita o ficheiro num só passo. Com `file` troca o conteúdo e deixa o endereço igual; com `new_name` muda o nome e o endereço muda com ele (o antigo deixa de responder). Se nada muda (mesmos bytes e mesmo nome) devolve `{unchanged: true}` sem escrever nem registar nada. `422 nothing_to_change` sem nenhum dos dois, `422 invalid_name`, `409 name_taken` se o nome novo já existe (nada fica alterado), `404 not_found`, mais os erros do envio. **Pede a palavra-passe outra vez.** Ações do registo: `files.rename` (`name`, `previous_name`) e/ou `files.replace` (`name`, `size_bytes`, `previous_size_bytes`), conforme o que mudou; a rota declara `files.replace`. `{name}` pode levar a pasta (`PUT /api/admin/files/documentos/guia`); mudar a pasta é mudar o nome (`new_name=outra/guia`), com o mesmo registo `files.rename`.
- `DELETE /api/admin/files/{name}`: `{name}`. `404 not_found`. **Pede a palavra-passe outra vez.** Ação: `files.delete`.
- `GET|HEAD /api/files/{name}.pdf` (ou `/api/files/{pasta}/{name}.pdf`) (público, sem conta): o PDF, `inline`, com `ETag` (o sha-256) e `Cache-Control: no-cache`; `If-None-Match` igual dá `304` sem ler os bytes; `404` se não existe. Numa pasta reservada responde sempre `404`.

O nginx do frontend responde a `/<nome>.pdf` com o que o backend devolve em `/api/files/<nome>.pdf`; **não há PDFs na imagem do site, por isso apagar um ficheiro (também a brochura) faz o endereço deixar de responder**. A rota de envio tem o seu próprio limite de corpo (26 MB) no nginx e no `RequestSizeLimitMiddleware`; todas as outras ficam no 1 MB de sempre.

## O que o frontend do painel espera

O painel do site (`frontend/src/admin/`, em `/admin`, carregado sob pedido e com `noindex`) é só uma vista: decide o que **mostra** pelas permissões de `GET /me`, mas quem decide é sempre o servidor.

- **Todos os pedidos** vão por `adminApi` (prefixo `/admin`, `credentials` do site) e as escritas levam `X-Admin-Request: 1`. Um `401` com `admin_login_required` ou `admin_session_expired` leva à entrada do painel; um `403` volta a ler `GET /me` (as permissões podem ter mudado).
- **Códigos de erro** (`detail.code`) traduzidos para português em `frontend/src/admin/errors.ts`; o ecrã nunca mostra texto do servidor, números de estado nem nomes de campos. Um código novo precisa de uma frase lá.
- **Respostas validadas** à mão (`parse.ts`, `accessApi.ts`, `auditApi.ts`): uma resposta fora da forma combinada é um erro, nunca uma lista a meio. Um campo novo e opcional não parte nada; mudar o nome ou o tipo de um sim.
- **Cópias no frontend** que um teste do backend (`tests/test_admin_frontend_contract.py`) compara com o código: as permissões, os departamentos (com os nomes que o ecrã mostra), os departamentos de acesso total e o máximo de resultados da procura de contas (`MAX_SEARCH_RESULTS`, de que depende refinar uma procura curta no browser sem perguntar outra vez).
- **Pesquisas à medida que se escreve** (Acessos e Registo): o texto vai sempre no corpo de um `POST`, nunca no URL; o ecrã espera uma pausa na escrita (600 ms com 1–2 letras, 250 ms com mais), cancela o pedido anterior, guarda as respostas só em memória (nada em disco) e as do Registo valem 30 s. Os limites por minuto (120 em cada) contam os pedidos que chegam ao servidor.
- **Horas** sempre em Lisboa (`formatDateTime`); o servidor devolve instantes em UTC.
- **Em local**: `scripts/painel-local.sh start` (no repositório de contexto) levanta a base de dados, a API e o frontend em https, com uma conta por departamento.

## Registo de ações

Tudo o que se muda na área de administração, e o que os comandos da VPS mudam, fica na tabela `admin_audit_log` (`app/domains/admin/audit.py`). Lê-se com `GET /api/admin/audit` (ver abaixo).

- **Mesma transação.** `record(db, AuditAction.X, actor=..., target_type=..., target_id=..., detail=...)` escreve na sessão da alteração: se esta for desfeita, a entrada vai com ela, e se a entrada não puder ser escrita a ação falha. Um comando da VPS passa `actor=cli_actor_label()` (`cli:<utilizador do servidor>`).
- **Lista fechada de ações** (`AuditAction`). O router do painel é um `AuditedRouter`: uma rota `POST`, `PUT`, `PATCH` ou `DELETE` tem de declarar a sua ação com `openapi_extra=audited(AuditAction.X)`, **senão o servidor nem arranca** (vale também para rotas escondidas do esquema). Dois testes reforçam: percorrem as rotas reais de `/api/admin` e um «canário» garante que o percurso as encontra (o FastAPI não lista num `app.routes` as rotas de um router incluído).
- **Sem dados pessoais.** `detail` leva ids e o que mudou. `check_detail` recusa chaves como `nif`, `email`, `phone`, `address` ou `password`, textos que pareçam um email ou um número de nove dígitos, e valores que não sejam dados simples. Abrir o NIF regista-se com `record_sensitive_read(..., fields=["nif"])` (só o nome do campo), que confirma a transação antes de a rota responder.
- **Só de acrescentar.** Em Postgres um gatilho recusa `UPDATE`, `DELETE` e `TRUNCATE`. `purge_old_entries` (entradas com mais de 730 dias, corre no `users.cleanup`) levanta a recusa só nessa transação e **só para entradas com mais de um ano**: quem consiga correr SQL com o papel da aplicação pode ligar a bandeira, mas não apaga o que aconteceu recentemente. Quem for dono da base de dados pode apagar o gatilho ou a tabela: o registo protege de erros e de código que só chega aos dados pelo papel da aplicação, não de quem administra a base de dados.
- **Quem fez.** Uma entrada é de uma conta (`user:<id>`) ou de um comando (`cli:<utilizador do servidor>`); uma restrição na tabela impede misturar. Num comando, o utilizador do servidor é partilhado, por isso **não diz qual das pessoas** o correu: os comandos que mudem acessos ou dinheiro devem receber o nome de quem os corre.
- **Contas com histórico não se apagam** (`ON DELETE RESTRICT`): apagar uma conta com entradas falha em vez de reescrever o registo.
- **Nos testes**, a limpeza da base (`db_session`) usa a mesma porta da purga; os testes do gatilho instalam o SQL da própria migration.

## Acrescentar uma rota

Regista-a no `router` de `app/domains/admin/router.py` (um `AdminRouter`) e declara **sempre** a permissão: `staff: StaffSession = Depends(require(Permission.X))`, ou `require_any_staff` se bastar ter um departamento. A dependência do router por si só não conta: **sem uma declarada na própria rota o servidor não arranca**. Se a rota escreve dados, declara também a ação do registo (`openapi_extra=audited(AuditAction.X)`); um `POST` que só lê usa `read_only_post()`. O teste `tests/test_admin_access.py` percorre as rotas reais de `/api/admin` e exige `401` para anónimos, `403` para uma conta sem departamento e o resultado certo de cada departamento (comparado com uma cópia independente da tabela, em `tests/test_admin_permissions.py`).

Uma permissão nova: acrescenta-a a `Permission`, diz que departamentos a têm em `permissions.py`, e atualiza a tabela de `painel-admin-permissoes.md` e a cópia do teste.

## Parceiros e patrocinadores (`content.partners`, só Presidente e Tech)

O que se guarda aparece logo na página inicial. Os logótipos só podem ser **WebP** (até 500 KB e 2000 píxeis
de lado, sem animação) e são guardados tal como são enviados, na base de dados. Níveis: `diamond`, `gold`,
`silver`, `partner`.

| Método e caminho | O que faz |
| --- | --- |
| `GET /api/admin/content/partners` | Lista, por nível e pela ordem escolhida |
| `POST /api/admin/content/partners` | Multipart `name`, `tier`, `logo` |
| `PUT /api/admin/content/partners/{id}` | Multipart com o que muda (`name`, `tier`, `logo`) |
| `PUT /api/admin/content/partners/order` | `{"tier": "gold", "ids": [3, 1, 2]}`, com todas as empresas do nível |
| `DELETE /api/admin/content/partners/{id}` | Remove a empresa e o logótipo que ficar sem uso |

As escritas pedem a palavra-passe outra vez e têm limite por minuto (`RATE_LIMIT_ADMIN_CONTENT_PER_MINUTE`).
Público: `GET /api/content/parceiros` e `GET /api/content/media/{sha256}.webp`.

## Equipa (`content.site`: Presidente, Tech e Marketing)

O que se guarda aparece logo na página da equipa. Os departamentos são fixos (o texto de cada um está em
`frontend/src/data/teamDepartments.ts`); no painel só se muda a ordem dos blocos na página. Duas pessoas podem
ter o mesmo nome. O cargo é opcional (até 60 caracteres) e a fotografia também.

As fotografias seguem as regras dos logótipos, e além disso **perdem os metadados** (EXIF e XMP, onde vão o
local e o aparelho), sem recomprimir a imagem. Uma fotografia que só fique direita por causa dos metadados é
recusada (`image_rotated`).

| Método e caminho | O que faz |
| --- | --- |
| `GET /api/admin/content/team` | A ordem dos departamentos e as pessoas, por essa ordem |
| `POST /api/admin/content/team` | Multipart `name`, `department`, `role` e `photo` (opcionais) |
| `PUT /api/admin/content/team/{id}` | Multipart `name`, `department`, `role` (vazio: sem cargo), `photo` ou `remove_photo` |
| `PUT /api/admin/content/team/order` | `{"department": "tecnologia", "ids": [3, 1, 2]}`, com todas as pessoas do departamento |
| `PUT /api/admin/content/team/departments` | `{"departments": [...]}`, com os seis departamentos, pela ordem da página |
| `DELETE /api/admin/content/team/{id}` | Remove a pessoa e a fotografia que ficar sem uso |

O registo de ações guarda o departamento e o que mudou, nunca o nome da pessoa. Público:
`GET /api/content/equipa`. A migração `f3a9c1d7e5b2` importa a equipa que estava no site. Se a API falhar, a
página mostra a cópia que vai no site (`frontend/src/data/Team.ts`), que **não** acompanha o que se muda no
painel.

## Agenda (`content.agenda`: Presidente, Tech, Marketing e Mesa)

O que se guarda aparece logo na página da Agenda (e na contagem da página Sobre). Os quatro dias são fixos. Cada
atividade tem o dia e as horas (`HH:MM`, hora de Lisboa); antes das 06:00 conta como a noite desse dia, na data
seguinte (a discoteca de sexta é à 00:00 de sábado). O fim é opcional; quando existe é depois do início, e só uma
noite passa da meia-noite, até às 06:00. As atividades podem sobrepor-se. A página ordena-as pela hora de início.

Sem imagem, o cartão mostra o `icon` escolhido; sem ele, a silhueta nas palestras e workshops e um ecrã nos
momentos. A migração `b7d2e9f4a1c6` deu a cada atividade o desenho que a página já mostrava.

Só as palestras e os workshops têm orador. A imagem é o retrato do orador quando o há, ou a imagem da atividade;
segue as regras das fotografias da equipa (só WebP, sem metadados). O identificador público de cada atividade
(`sex-1000-palestra`) nunca muda, mesmo que mude a hora ou o título: é por ele que o navegador de cada pessoa
guarda as sessões.

| Método e caminho | O que faz |
| --- | --- |
| `GET /api/admin/content/agenda` | As atividades, pela hora, também as escondidas |
| `POST /api/admin/content/agenda` | Multipart `day`, `start`, `title`, `kind`, `category`; opcionais `end`, `location`, `speaker`, `company`, `announce`, `icon`, `paid`, `hidden`, `image` |
| `PUT /api/admin/content/agenda/{id}` | O mesmo (o que não vier fica vazio), e `image` ou `remove_image` |
| `DELETE /api/admin/content/agenda/{id}` | Remove a atividade e a imagem que ficar sem uso |

O registo de ações guarda o título, o dia, a hora e o que mudou, nunca o orador. Público:
`GET /api/content/agenda` (sem as escondidas). A migração `a8c4e1f7b3d9` importa o programa que estava no site,
com os mesmos identificadores. Se a API falhar, a página mostra a cópia que vai no site
(`frontend/src/content/agenda.ts`), que **não** acompanha o que se muda no painel.
