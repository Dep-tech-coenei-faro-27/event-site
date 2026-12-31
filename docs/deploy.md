# Deploy

Como o event-site chega ao servidor e como o operar. Está escrito para quem faz isto pela primeira vez, por isso lê-o
até ao fim antes de mexeres no servidor.

## Visão geral

O site corre numa VPS com o Docker Compose, e o deploy é feito pelo GitHub Actions. O `docker-compose.yml` da raiz tem
quatro serviços:

| Serviço    | Imagem                | O que faz                                                                                                                                                    |
|------------|-----------------------|--------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `postgres` | `postgres:16-alpine`  | A base de dados. Só fala com o backend, dentro do Docker.                                                                                                    |
| `backend`  | `backend/Dockerfile`  | A API (FastAPI), como utilizador sem privilégios (uid 10001). Aplica as migrations ao arrancar.                                                              |
| `frontend` | `frontend/Dockerfile` | O nginx (sem root, porta 8080): serve o site e **encaminha `/api` e `/media` para o backend**. É a única porta de entrada para a internet, através do túnel. |

As portas publicadas no servidor (5432, 8000 e 8080) ficam todas ligadas a `127.0.0.1`: não são acessíveis de fora da
máquina.
| `tunnel` | `cloudflare/cloudflared` | Liga o servidor à Cloudflare sem abrir portas. |

**O site e a API ficam no mesmo endereço** (por exemplo `https://eneifaro.pt` e `https://eneifaro.pt/api`). Por isso não
há CORS entre eles, o cookie de sessão funciona sem configuração extra e o endereço da API não tem de ser configurado no
build.

No painel da Cloudflare (Zero Trust, Tunnels, rotas de aplicação publicadas), o endereço público do túnel tem de apontar
para **`http://frontend:8080`**. Se apontar para o backend, o site não aparece.

## Como funciona o deploy

O `.github/workflows/cd.yml` corre depois de o "CI - Backend" passar num push para a **`main`** (ou à mão, em
Actions, com "Run workflow"). Há um só deploy de cada vez, e cada um espera pela aprovação de um revisor do
environment `production` (Settings > Environments).

**A `main` é a produção; o `dev` integra e testa e já não faz deploy.** Para pôr o `dev` no ar abre-se um Pull Request de
`dev` para `main`; quando se funde, o CI da `main` passa e o CD pede a aprovação. O ramo por omissão continua a ser o `dev`
(é para onde vão os Pull Requests do dia a dia), e o `workflow_run` lê o `cd.yml` do ramo por omissão.

Os passos, por ordem:

1. Copia o código para `/home/debian/enei/event-site` e escreve o `backend/.env` e o `tunnel.env` (permissões 600) a
   partir dos Secrets do repositório.
2. **Constrói as imagens novas e confirma que o backend aceita o `.env`**, tudo antes de parar o que está a correr. Se
   faltar um segredo ou for inseguro, o deploy pára aí e o site atual continua de pé.
3. **Aplica as migrations antes de trocar o código** (num contentor descartável com a imagem nova). Se falharem, o site
   que está a correr não foi parado e a base de dados ficou como estava.
4. Faz `down` e `up -d --build`. Há cerca de 15 segundos sem site em cada deploy.
5. Só dá o deploy por bom se o `/api/health` responder (testado por dentro do contentor). Se não responder, o job falha
   e mostra o log do backend.

Como as migrations correm antes de trocar o código, **cada migration tem de funcionar com a versão anterior do código**
(acrescentar colunas e tabelas, sem apagar nem renomear). Nos Pull Requests, o passo "New migrations are safe for the
previous code" (`scripts/check_migrations.py`) recusa `drop_column`, `drop_table`, renomeações e semelhantes. Se tiver
mesmo de ser, a linha (ou a linha de cima) leva um comentário `# destructive: ok - motivo`, e deve ser feito em dois
deploys. O CI também aplica todas as migrations a uma base vazia, confirma que não há diferenças em relação aos modelos
e testa o `downgrade` (passo "Check migrations").

## A imagem e as dependências no CI

Além dos testes, o CI apanha imagens que não arrancam e dependências com vulnerabilidades conhecidas. São jobs à parte,
que correm em paralelo com os testes; os do backend fazem parte do "CI - Backend", por isso **uma falha também impede o
deploy**.

- **"Backend image starts"** (`scripts/check-backend-container.sh`): constrói a imagem do `backend/Dockerfile` e
  arranca-a como no servidor, contra um PostgreSQL vazio: o entrypoint aplica as migrations e o uvicorn sobe com
  `ENVIRONMENT=prod` (com segredos gerados na hora, por isso a validação de produção também corre). Espera até 30 s por
  `/api/health` e corre o teste de fumo. Se o contentor parar ou não responder, falha e mostra os registos. Nenhum
  email sai: o `SMTP_HOST` é um domínio `.invalid` e o worker do outbox está desligado.
- **"Frontend image builds"**: `docker build` do `frontend/Dockerfile` (npm ci, build e nginx).
- **"Dependency audit"** (`scripts/audit_deps.py`): `pip-audit` sobre o `backend/uv.lock`, sem o grupo dev, e
  `npm audit --omit=dev` no frontend, onde só contam as vulnerabilidades `high` e `critical`. As dependências de
  desenvolvimento (testes, lint, o servidor do Vite) não vão para as imagens e ficam de fora.

Para correr o mesmo localmente:

```bash
python3 scripts/audit_deps.py backend     # precisa do uv
python3 scripts/audit_deps.py frontend    # precisa do npm
# Uma base vazia e um utilizador cuja palavra-passe não seja "postgres" (a validação de produção recusa-a):
POSTGRES_PORT=5434 POSTGRES_USER=... POSTGRES_PASSWORD=... POSTGRES_DB=... sh scripts/check-backend-container.sh
```

### Vulnerabilidades nas dependências

Quando o audit falha, a saída diz o pacote, o aviso (GHSA, CVE ou PYSEC) e a versão que o corrige. Por ordem de
preferência:

1. **Atualizar:** `uv lock --upgrade-package NOME` no backend, `npm audit fix` no frontend, e correr os testes.
2. **Exceção:** se ainda não houver correção, ou se a correção partir alguma coisa e a falha não nos afetar, acrescenta
   uma entrada em `audit-exceptions.toml` (na raiz) com o ecossistema, o identificador, o pacote, o motivo e a data de
   revisão (`review_by`). Uma exceção sem motivo ou sem data faz o CI falhar, e depois da data de revisão volta a
   falhar até alguém ver outra vez. Não ponhas datas a mais de um ou dois meses.

Um aviso novo pode aparecer sem ninguém mudar nada, e então o CI de `dev` fica vermelho e não há deploy até se resolver
como acima. Se for urgente pôr uma correção no ar antes disso, o "Run workflow" do CD (ver "Reverter um deploy") faz o
deploy sem esperar pelo CI.

## Secrets do repositório

Estão em Settings, Secrets and variables, Actions, e **nunca vão para o Git**. Um segredo em falta fica vazio no `.env`,
e é o passo 2 acima que o apanha.

- **Acesso à VPS:** `VPS_HOST`, `VPS_USERNAME`, `VPS_SSH_PORT` e a chave privada do CD, `VPS_SSH_KEY` (uma chave `ed25519` só para o CD, sem frase-passe; a pública está no `authorized_keys` do utilizador da VPS).
- **Túnel:** `TUNNEL_TOKEN`.
- **Base de dados:** `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `POSTGRES_HOST`, `POSTGRES_PORT`.
- **Sessões e tokens:** `JWT_SECRET_KEY`, `JWT_ALGORITHM`, `JWT_ACCESS_TOKEN_EXPIRE_MINUTES`,
  `JWT_ACCESS_TOKEN_LONG_EXPIRE_MINUTES`, `JWT_EMAIL_VERIFICATION_EXPIRE_MINUTES`,
  `PASSWORD_RESET_TOKEN_EXPIRE_MINUTES`.
- **Email:** `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `EMAIL_SENDER`; o SMTP de reserva (opcional)
  `SMTP2_HOST`, `SMTP2_PORT`, `SMTP2_USER`, `SMTP2_PASSWORD`, `SMTP2_EMAIL_SENDER`, e a Variable `SMTP_DAILY_LIMIT`.
- **Pagamentos:** `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `MBWAY_KEY`, `MBWAY_AUTH_TOKEN` (segredos), e as Variables `PAYMENTS_PROVIDER`, `STUDENT_EMAIL_DOMAINS`, `PAYMENTS_MODE`, `STRIPE_ALLOW_TEST_KEY` (só no staging), `RATE_LIMIT_PAYMENT_PER_MINUTE` e `PAYMENTS_SIMULATED_CONFIRM_AFTER_SECONDS`.
- **Limites:** a Variable `RATE_LIMIT_LOGIN_PER_IP_PER_MINUTE` (opcional; sem ela fica o valor do código, 60).
- **Alertas:** os Secrets `ALERT_DISCORD_WEBHOOK` e `WATCHDOG_URL` e a Variable `ALERT_EMAIL_TO`.
- **Resto:** `PROJECT_NAME`, `DEBUG`, `FRONTEND_URL`, `CORS_ALLOW_ORIGINS`.

Regras para criar os valores:

- `JWT_SECRET_KEY` novo, com 32 ou mais caracteres (nunca o do `.env.example`):
  `python -c "import secrets; print(secrets.token_urlsafe(48))"`.
- `QR_SECRET_KEY` novo e diferente da `JWT_SECRET_KEY`, com a mesma regra de 32 ou mais caracteres (assina os QR codes).
- `POSTGRES_PASSWORD` própria (em produção não pode ser `postgres`).
- Nunca faças commit de um `.env`. Se um segredo aparecer num commit ou num log, trata-o como roubado e troca-o.
- O GitHub esconde nos logs qualquer texto igual ao valor de um segredo (por exemplo, todos os `1` aparecem como `***`
  se um segredo for `1`). É normal.

## Variáveis do backend

Com `ENVIRONMENT=prod` (o valor por omissão) o backend **não arranca** se alguma regra de segurança falhar, e a mensagem
de erro diz qual.

| Variável                                                                              | Produção                          | Notas                                                                                                                                                                               |
|---------------------------------------------------------------------------------------|-----------------------------------|-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `ENVIRONMENT`                                                                         | `prod`                            | Em `dev` escreve-se `ENVIRONMENT=dev` (o `.env.example` já o faz). Em `prod` o `/docs` e o `/openapi.json` não existem.                                                             |
| `DEBUG`                                                                               | `false`                           | Com `true` as respostas mostram tracebacks, e o arranque em produção recusa-o.                                                                                                      |
| `JWT_SECRET_KEY`                                                                      | obrigatório                       | Pelo menos 32 caracteres e diferente dos valores de exemplo.                                                                                                                        |
| `QR_SECRET_KEY`                                                                       | obrigatório                       | Assina os QR codes dos bilhetes. Pelo menos 32 caracteres, diferente dos valores de exemplo e da `JWT_SECRET_KEY`.                                                                  |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `POSTGRES_HOST`, `POSTGRES_PORT` | obrigatórios                      | `POSTGRES_HOST` é o nome do serviço no compose (`postgres`).                                                                                                                        |
| `FRONTEND_URL`                                                                        | `https://...`                     | Usado nos links dos emails. Tem de ser `https`.                                                                                                                                     |
| `CORS_ALLOW_ORIGINS`                                                                  | `https://...`                     | Lista (JSON ou separada por vírgulas) com as origens do frontend. Nunca aceita `*`, e em produção todas têm de ser `https`. Com o site e a API no mesmo endereço, quase não se usa. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `EMAIL_SENDER`                | obrigatórios                      | `SMTP_HOST` e `EMAIL_SENDER` são obrigatórios em produção.                                                                                                                          |
| `SMTP_SECURITY`                                                                       | `auto`                            | `auto` usa TLS direto na porta 465 e STARTTLS nas outras. Também aceita `starttls` e `ssl`. `none` só serve para o Mailpit local e é recusado em produção.                          |
| `SMTP_TIMEOUT_SECONDS`                                                                | `5`                               | Tempo máximo de espera pelo servidor SMTP.                                                                                                                                          |
| `SMTP2_HOST`, `SMTP2_PORT`, `SMTP2_USER`, `SMTP2_PASSWORD`, `SMTP2_EMAIL_SENDER`      | vazios (sem reserva)              | Segundo SMTP, só usado quando o primeiro esgota a quota ou falha (ver «SMTP de reserva»).                                                                                           |
| `TICKET_STOCK_LIMIT`                                                                  | `600`                             | Bilhetes à venda no site, um número só para todas as modalidades (não conta os da organização nem dos convidados). `0` fecha a venda.                                              |
| `SMTP_DAILY_LIMIT`                                                                    | `0`                               | Envios por dia UTC do primeiro SMTP antes de passar ao segundo. `0`: só a recusa do fornecedor conta.                                                                               |
| `EMAIL_REMINDER_DAILY_LIMIT`                                                          | `100`                             | Lembretes que podem sair por dia UTC. `0`: ficam todos à espera (ver «Ordem da fila e lembretes»).                                                                                  |
| `JWT_ACCESS_TOKEN_EXPIRE_MINUTES`, `JWT_ACCESS_TOKEN_LONG_EXPIRE_MINUTES`             | `60`, `10080`                     | Duração da sessão: 60 minutos, ou 7 dias com "lembrar-me".                                                                                                                          |
| `JWT_EMAIL_VERIFICATION_EXPIRE_MINUTES`, `PASSWORD_RESET_TOKEN_EXPIRE_MINUTES`        | `30`, `15`                        | Validade dos links dos emails.                                                                                                                                                      |
| `FORWARDED_ALLOW_IPS`                                                                 | `172.16.0.0/12` (valor da imagem) | Ver "IP dos visitantes".                                                                                                                                                            |
| `RATE_LIMIT_*`                                                                        | opcional                          | Limites de pedidos (ver `docs/api-auth.md`). Mantém `RATE_LIMIT_ENABLED=true`.                                                                                                      |
| `RATE_LIMIT_LOGIN_PER_IP_PER_MINUTE`                                                  | `60`                              | Inícios de sessão por minuto por IP. Vem da Variable do mesmo nome, que o CD só escreve no `.env` se existir (ver «Antes do evento»). |
| `MAX_REQUEST_BYTES`                                                                   | `1048576`                         | Tamanho máximo do corpo de um pedido (1 MB). Acima disso a API responde `413`. O nginx tem o mesmo limite.                                                                          |
| `UNVERIFIED_ACCOUNT_TTL_DAYS`                                                         | `7`                               | Dias até as contas não verificadas serem apagadas.                                                                                                                                  |
| `PAYMENTS_MODE`                                                                       | `off` (`live` no evento)          | `off`, `simulated` ou `live`. Em `live` exige `MBWAY_KEY`, `MBWAY_BASE_URL` em `https` e `MBWAY_CALLBACK_KEY` (ver "Abrir a bilheteira").                                           |
| `PAYMENTS_PROVIDER` | `stripe` | `stripe` ou `ifthenpay`: o gateway usado em `PAYMENTS_MODE=live`. |
| `STRIPE_WEBHOOK_SECRET` | obrigatório em `live` com `stripe` | Segredo de assinatura do webhook do Stripe (`whsec_...`), que o painel mostra quando se regista `https://<domínio>/api/payment/stripe/webhook`. Secret do GitHub. |
| `STRIPE_SECRET_KEY` | obrigatório em `live` com `stripe` | Chave secreta do Stripe (`sk_...`; `sk_test_` no sandbox). Secret do GitHub; o backend não arranca em `live` com `stripe` sem ela. Em `ENVIRONMENT=prod` **recusa uma chave de teste** (ver `STRIPE_ALLOW_TEST_KEY`). |
| `STRIPE_ALLOW_TEST_KEY` | `false` | Só no **staging**: `true` deixa o backend arrancar em `prod` com uma chave `sk_test_`. É uma Variable do GitHub (o CD só a escreve quando existe). **Apaga-a no dia de passar à chave real:** com o sandbox o MB WAY aprova qualquer número de telemóvel, por isso um servidor de produção que ficasse com a chave de teste dava bilhetes sem cobrar a ninguém. Com ela ligada o arranque deixa um aviso no log. |
| `MBWAY_CALLBACK_KEY`                                                                  | obrigatório em `live`             | Chave anti-phishing do backoffice da ifthenpay. O backend recusa o callback sem ela e não arranca em `live` sem a ter.                                                              |
| `PAYMENTS_SIMULATED_CONFIRM_AFTER_SECONDS`                                             | `0`                               | O gateway simulado confirma o pagamento ao fim destes segundos. Só é permitido com `PAYMENTS_MODE=simulated`; com `live` ou `off` o backend recusa arrancar.                        |

A lista completa e os valores por omissão estão em `backend/app/core/config.py`.

## IP dos visitantes

Os limites de pedidos contam por IP, e o IP real chega no cabeçalho `X-Forwarded-For` (Cloudflare, depois nginx, depois
backend). A imagem do backend já confia nas redes privadas do Docker (`FORWARDED_ALLOW_IPS=172.16.0.0/12`), por isso
cada visitante conta em separado. Se o valor deixar de estar certo, o backend avisa no arranque (`FORWARDED_ALLOW_IPS`),
porque todos os visitantes passariam a partilhar o mesmo limite.

Só mudes isto se pores um proxy fora do Docker. E só uses `FORWARDED_ALLOW_IPS=*` se o backend **não** for acessível sem
passar pelo proxy, senão qualquer pessoa inventa o cabeçalho e foge aos limites.

## Migrations

O `docker-entrypoint.sh` corre `alembic upgrade head` sempre que o contentor arranca, e o CD também as corre antes de
trocar o código (sem nada para migrar, não faz nada). Se uma migration falhar, o contentor pára em vez de servir sobre
uma base mal migrada.

- Se alguma vez correres mais do que um contentor do backend, define `RUN_MIGRATIONS=false` em todos menos um.
- Para ver o estado: `$COMPOSE exec -T backend /app/.venv/bin/alembic current` (o `$COMPOSE` está definido em "Comandos
  na VPS").
- **Faz uma cópia de segurança antes de um deploy com migrations novas** (ver "Cópias de segurança").

## Comandos na VPS

Todos na pasta do projeto:

```bash
cd ~/enei/event-site
COMPOSE="docker compose --env-file backend/.env --env-file tunnel.env"

$COMPOSE ps                       # estado dos contentores
$COMPOSE logs --tail 50 backend   # logs do backend
$COMPOSE restart backend          # reiniciar (as migrations voltam a correr, sem efeito)
$COMPOSE logs backend 2>&1 | grep auth_event=login_failed | tail   # inícios de sessão falhados
```

Os eventos de autenticação (`auth_event=login_succeeded`, `login_failed`, `password_changed`) trazem só o id da conta
e um hash do IP, nunca o email nem a password (ver «Registo de eventos» em `docs/api-auth.md`). Muitos `login_failed`
com o mesmo `ip_hash` e contas diferentes é alguém a tentar palavras-passe.

## Abrir a bilheteira

A migration cria as quatro modalidades com `price_cents` a `NULL`, o que mantém a bilheteira **fechada**: `POST
/api/payment/initiate` responde `503` sem criar transação. Os preços não vivem no `.env`; ficam na tabela `ticket_tiers` e
mudam-se em runtime:

```bash
$COMPOSE exec -T backend /app/.venv/bin/python -m app.domains.payments.set_price geral 3500
$COMPOSE exec -T backend /app/.venv/bin/python -m app.domains.payments.set_price acesso 2500
```

- O preço é com IVA, em cêntimos, e tem de ser maior que zero.
- **Fim do Early Bird (automático e definitivo):** com `set_price … --normal …` o preço normal fica guardado como alternativo. Quando chega **`EARLY_BIRD_ENDS_AT`** (por omissão 2027-02-01T00:00:00+00:00, isto é, depois de 31/1) **ou** há **`EARLY_BIRD_TICKET_LIMIT`** lugares ocupados (300 por omissão, todas as modalidades juntas, bilhetes pagos **e pagamentos à espera que ainda estão dentro do prazo de 4 minutos**; um checkout abandonado, já fora do prazo, não conta, porque o fim é irreversível), o que vier primeiro, o site **escreve o preço normal como preço** de cada modalidade que o tenha guardado e limpa o `--normal`: é o que `set_price <modalidade> <preço normal>` faz. **A partir daí é definitivo**: o preço Early Bird não volta, nem que um pagamento falhe ou um bilhete seja reembolsado e fique um lugar livre, e o site deixa de mostrar o riscado, o «Poupas» e o aviso de Early Bird. Quem fecha o Early Bird é a compra que ocupa o último lugar (ou a primeira compra depois da data); só ler os preços não escreve nada. O preço Early Bird nunca é dado a mais gente do que o limite. Um pagamento já iniciado mantém o preço com que começou, e o checkout manda o preço que a pessoa viu (`expected_price_cents`): se mudou, o servidor recusa com 409 e não cobra. **Só muda a modalidade que tem o preço normal guardado**: `set_price --show` mostra, para cada modalidade, o preço guardado, o normal e o que está em vigor, e avisa das que não mudariam (sai com código 1; ignora o aviso depois de o Early Bird ter acabado). Um `set_price` sem `--normal` apaga o preço normal guardado. Os valores por omissão estão em `config.py`.
- **Early Bird:** `set_price <modalidade> <preço> --normal <preço normal>` mostra o preço normal riscado na página de bilhetes; **sem `--normal` o preço normal apaga-se**, por isso a troca para o preço normal é `set_price <modalidade> <preço normal>`. Nada é cobrado pelo preço normal.
- **Pedir o tamanho da camisola a quem comprou antes de ele ser pedido:** os bilhetes de estudante (`acesso`, `refeicoes`, `completo`) levam camisola e o tamanho pede-se no checkout; quem já tinha comprado fica sem tamanho. `$COMPOSE exec -T backend /app/.venv/bin/python -m app.domains.payments.ask_shirt_size` só conta quantos são (não envia nada); com `--send` põe um email na fila para cada um, que o escolhe na área pessoal (`PUT /api/users/me/shirt-size`). Repetir o comando dentro da semana não pede duas vezes à mesma pessoa; passada a semana, volta a pedir a quem ainda não escolheu. Só escreve contagens, nunca nomes nem emails. Passada a data limite, não envia nada. Até quando se pode mudar o tamanho define-se no painel (`/admin/logistica`); sem data no painel vale a Variable `SHIRT_SIZE_CHANGE_UNTIL` (data ISO 8601 com fuso) e, sem ela, 31/03/2027 às 23:59.
- **Perguntar as restrições alimentares a quem ainda não indicou (uma só vez):** vai a quem tem um bilhete pago com refeições e não indicou nada no momento em que se corre. Corre-se no dia do deploy em que o email do bilhete passa a ter a frase sobre as restrições, para chegar a quem comprou antes. `$COMPOSE exec -T backend /app/.venv/bin/python -m app.domains.users.ask_dietary` só conta quantos são; com `--send` põe um email na fila para cada um e regista na tabela `one_off_emails` que foi feito. Sai como lembrete: no fim da fila e dentro do limite diário (ver «Ordem da fila e lembretes»). **Um segundo envio é recusado** (mesmo corrido ao mesmo tempo). Passada a data limite das restrições, não envia nada, e a frase sobre as restrições deixa de ir no email do bilhete. Só escreve contagens, nunca nomes nem emails.
- **Conferir as vendas com o Stripe (só leitura):** `$COMPOSE exec -T backend /app/.venv/bin/python -m app.domains.payments.reconcile` compara todos os pagamentos do Stripe com os da base e lista só o que não bate (dinheiro recebido que o site não contou, venda contada que o Stripe não recebeu, valores diferentes, reembolso feito no painel com o bilhete ainda válido, **disputas (chargebacks)**, que o site não trata: responde-se no painel do Stripe antes do prazo e, se a disputa se perder, cancela-se o bilhete à mão com `cancel_ticket`). Com `--list` escolhe-se a listagem: `site` (tudo o que o site registou), `stripe` (tudo o que o Stripe registou), `side` (as duas lado a lado, uma linha por pagamento, com o resultado) ou `all` (como `side`, com ids e datas). `--since 2026-11-09` limita a partir de um dia, `--paid` tira os pagamentos que nunca se concluíram, `--csv vendas.csv` grava a listagem escolhida, `--fees` junta a taxa e o líquido do Stripe e `--with-nif` junta o NIF dado na compra (dado pessoal: só quando é preciso, para as faturas). Nunca escreve nomes, emails nem telefones. Sai com código 1 se algo não bater. Uma chave restrita precisa de ler PaymentIntents e Charges (com `--fees`, também Balance transactions).
- **Não há stock por modalidade.** Os bilhetes à venda no site são **um número só para todas as modalidades**: a Variable `TICKET_STOCK_LIMIT` (600 por omissão; os bilhetes da organização e dos convidados não contam). Um pagamento confirmado ou à espera ocupa um lugar; um falhado, expirado ou reembolsado liberta-o. Quando o total chega ao limite, **todas** as modalidades ficam esgotadas. Para o mudar: `gh variable set TICKET_STOCK_LIMIT --body 550` e correr o CD (o backend lê-o no arranque).
- Em `live`, no backoffice da ifthenpay configure o URL de callback como
  `https://<domínio>/api/payment/callback` e a chave anti-phishing em `MBWAY_CALLBACK_KEY`. A ifthenpay chama este
  endpoint (GET) para confirmar o pagamento e emitir o bilhete; a chave nunca fica nos logs (o nginx mascara a query
  string). Sem a chave, o callback é recusado com `403`.
- `PAYMENTS_MODE` escolhe o gateway: `off` (por omissão; `/initiate` responde `503`), `simulated`
  (dev/staging, responde sempre `pending` sem contactar ninguém) ou `live` (gateway real escolhido por `PAYMENTS_PROVIDER`: `stripe`, por omissão, exige `STRIPE_SECRET_KEY`; `ifthenpay` exige
  `MBWAY_KEY` e um `MBWAY_BASE_URL` em `https`; senão o backend não arranca). Em `prod` com `simulated` fica um aviso no arranque.
- Para testar a confirmação do pagamento sem ifthenpay, com `simulated` define
  `PAYMENTS_SIMULATED_CONFIRM_AFTER_SECONDS` com um valor > 0: o pagamento passa a `confirmed` ao fim desses segundos.
  Só é permitido com `PAYMENTS_MODE=simulated`; com `live` ou `off` o backend recusa arrancar com ele ligado.

Em produção, `PAYMENTS_MODE=live` sem `MBWAY_KEY` (em falta, vazia ou só com espaços em branco) faz o backend recusar arrancar.

## Verificar a conta do Stripe

```bash
$COMPOSE exec -T backend /app/.venv/bin/python -m app.domains.payments.stripe_check
```

Só lê, não altera nada no Stripe e não imprime segredos. Mostra se a chave é de **teste ou real**, a conta a que pertence (id e nome), se o **MB WAY está ativo** nessa conta, e se existe um endpoint de webhook **ativo para este site** (`FRONTEND_URL` + `/api/payment/stripe/webhook`), com os quatro eventos (`payment_intent.succeeded`, `payment_intent.payment_failed`, `payment_intent.canceled` e `charge.refunded`) e no mesmo modo que a chave. Sai com erro se algo estiver mal; quando falta o endpoint diz para onde apontam os que a conta tem. Corre-o depois de mudar as chaves ou o webhook, e antes de abrir as vendas. **Não consegue** dizer se `STRIPE_WEBHOOK_SECRET` é o segredo desse endpoint (o Stripe só o mostra uma vez): isso vê-se no primeiro pagamento, com `POST /api/payment/stripe/webhook … 200` no log do `backend`. Uma conta partilhada com outro site (por exemplo o sandbox do NEEI) recebe os eventos dos dois nos dois endpoints; os pagamentos que não têm a nossa referência são ignorados com `200`.

## Nome, email, NIF e morada no Stripe

Todo o pagamento leva o **nome** e o **email** da conta (em `billing_details` e nos metadados `name` e `email`), para o tesoureiro os ver no painel e nas exportações. Quando a pessoa preenche o NIF no checkout, ele vai para o Stripe nos **metadados do pagamento** (`nif`), ao lado da referência `ENEI-…`, para quem emite a fatura o ver no painel e nas exportações. Com o NIF vai também a **morada da fatura** (`billing_details.address`, país PT, e o metadado `address`); sem NIF, não vai nem NIF nem morada. O Stripe é subcontratante e guarda o pagamento por obrigação legal, por isso um pedido de apagamento de dados **não** remove o pagamento no Stripe, mas podem retirar-se os dados pessoais: no painel, em Payments, abrir o pagamento, editar os metadados e apagar as chaves `nif`, `address`, `name` e `email`. A fatura já emitida não se altera. A Privacidade diz que o nome, o email, o NIF e a morada são partilhados com o Stripe.

## Pagamentos a reembolsar

Uma transação `refund_due` é um pagamento que chegou mas a que não se pode dar bilhete: a pessoa já tinha um, ou a modalidade esgotou depois de o pagamento ter sido dado por terminado. **Não devia acontecer**: um lugar fica reservado enquanto o pagamento espera (só o MB WAY o termina) e uma pessoa só pode ter um pagamento à espera. Se acontecer, não ocupa stock e o backend regista um erro `Payment ENEI-... needs a refund`, que deve ser investigado e depois reembolsado (ver o comando abaixo; uma transação da ifthenpay reembolsa-se à mão no painel dela). Para os listar:

```bash
$COMPOSE exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<'SQL'
SELECT t.reference, t.user_id, t.amount_cents, t.confirmed_at
FROM transactions t
WHERE t.status = 'refund_due'
ORDER BY t.confirmed_at;
SQL
```

### Reembolsar pelo Stripe

```bash
$COMPOSE exec -T backend /app/.venv/bin/python -m app.domains.payments.refund ENEI-XXXXXXXXXX   # um pagamento
$COMPOSE exec -T backend /app/.venv/bin/python -m app.domains.payments.refund --due             # todos os refund_due
```

Funciona com um `refund_due` e com um pagamento `confirmed` (o bilhete **desse** pagamento é cancelado e o lugar liberta-se; o bilhete de outro pagamento da mesma pessoa nunca é tocado). Chama `POST /v1/refunds` com o valor cobrado, depois de confirmar no Stripe que o PaymentIntent é deste pagamento, está pago e foi pago pelo valor certo; senão não reembolsa. **É seguro repetir**: o Stripe recebe uma chave de idempotência por pagamento, e um pagamento já `refunded` fica como está sem voltar a chamar o Stripe. Se o Stripe estiver em baixo o pagamento mantém o estado e basta repetir. Mostra só a referência e o valor, nunca dados da pessoa. Com uma transação da ifthenpay recusa e diz para a reembolsar no painel dela. Depois do reembolso a pessoa é avisada por fora do sistema.

O reembolso fica registado no Stripe (painel, em *Payments*, no pagamento) e nos logs do backend (`Payment ENEI-... refunded (… cents, refund …)`); a base só guarda o estado `refunded`. No MB WAY o id do reembolso começa por `pyr_` (não por `re_`) e o estado é `pending` durante alguns segundos antes de `succeeded`; o comando aceita os dois.

### Reembolso feito no painel do Stripe

Quem reembolsa um pagamento no painel do Stripe (por exemplo, o tesoureiro) não precisa de fazer mais nada: o Stripe envia `charge.refunded` ao webhook e o site cancela o bilhete desse pagamento, liberta o lugar e passa o pagamento a `refunded`. **Para isso o endpoint do webhook tem de ter o evento `charge.refunded` ligado** (Developers, Webhooks, o endpoint, «Select events»); sem ele o reembolso fica feito no Stripe e o bilhete continua válido no site. Só conta o reembolso **total**; um parcial fica no log (`was partly refunded at Stripe`) e o bilhete não se toca. Verifica-se vendo no log `Payment ENEI-… was refunded at Stripe`.

### Retirar um bilhete sem reembolsar

Depois de o pagamento concluído e o bilhete dado **não há reembolso**. Se alguém pede por email e se acorda devolver uma parte, o dinheiro devolve-se à mão no painel do Stripe e o bilhete retira-se com:

```bash
$COMPOSE exec -T backend /app/.venv/bin/python -m app.domains.payments.cancel_ticket ENEI-XXXXXXXXXX --dry-run   # só diz o que faria
$COMPOSE exec -T backend /app/.venv/bin/python -m app.domains.payments.cancel_ticket ENEI-XXXXXXXXXX             # cancela
```

Cancela o bilhete **deste** pagamento, liberta o lugar (a pessoa pode voltar a comprar) e passa o pagamento a `refunded`. **Nunca chama o Stripe**: o dinheiro trata-se à parte. Um bilhete de outro pagamento da mesma pessoa nunca é tocado, e repetir o comando é seguro (diz `ticket already cancelled`). Recusa uma referência desconhecida e um pagamento sem bilhete (`pending`, `failed`, `expired`, `refund_due`). Só imprime a referência. Não é o comando para um erro nosso: nesse caso é o `refund` (valor total).

### Reembolso automático dos `refund_due`

Um `refund_due` é um erro nosso (a pessoa pagou e não há bilhete para dar), por isso o reembolso é sempre o total e não precisa de ninguém a decidir. Para não ficar à espera de alguém reparar no log, o servidor corre `refund --due` de 5 em 5 minutos. Com o cron do sistema (o mesmo da limpeza diária), uma linha no `crontab -e` do utilizador `debian`:

```
*/5 * * * * cd /home/debian/enei/event-site && flock -n /tmp/enei-refund.lock docker compose --env-file backend/.env --env-file tunnel.env exec -T backend /app/.venv/bin/python -m app.domains.payments.refund --due --quiet >> /home/debian/enei/refund.log 2>&1
```

- **`--due` só toca nos `refund_due`.** Um bilhete pago nunca é reembolsado por aqui. **Política (26/10): depois de o pagamento concluído e o bilhete dado, o reembolso não é permitido.** Um pedido de uma pessoa chega por email, trata-se à mão e só pode ser **parcial** (reembolso no painel do Stripe), e depois retira-se o bilhete à pessoa também à mão (painel de administração ou no servidor). O comando `refund ENEI-XXXXXXXXXX` reembolsa o valor **total** e serve para os nossos erros, não para pedidos de pessoas.
- **`--quiet`** não escreve nada quando não há nada à espera e põe a hora (UTC) em cada linha: o `refund.log` só cresce quando alguém é reembolsado ou quando uma tentativa falha. O `flock -n` impede que duas corridas se sobreponham.
- **Se uma tentativa falhar** (o Stripe em baixo, ou um pagamento que não passa as verificações), a linha `ENEI-…: NOT refunded: …` fica no `refund.log` e repete-se na corrida seguinte, até resolver. Convém olhar para o `refund.log` todos os dias: `grep 'NOT refunded' /home/debian/enei/refund.log | tail`. Um `refund_due` que falhe sempre precisa de uma pessoa a ver porquê.
- **Para confirmar que funciona:** `crontab -l`, `systemctl is-active cron`, e corre o comando uma vez à mão (sem `--quiet` imprime `Nothing waiting for a refund.`). Se houver um `refund_due`, a corrida seguinte escreve `…Z ENEI-…: refunded (…)` e a transação passa a `refunded`.

### Se o webhook falhar (a rede de segurança)

O webhook do Stripe (`payment_intent.succeeded`) é o caminho principal para confirmar um pagamento, mesmo com a página fechada. Se ele não chegar (segredo errado, VPS em baixo na hora, falha do Stripe), há três mecanismos que perguntam ao Stripe pelo estado e aplicam a resposta como o webhook faria (bilhete, email, ou lugar libertado). São idempotentes: se o webhook chegar depois, não duplica nada.

1. **A página de espera** (já existia): enquanto a pessoa a tem aberta, o backend pergunta ao Stripe de poucos em poucos segundos.
2. **A área pessoal:** quem saiu da página de espera e abre a conta vê o bilhete logo que o Stripe diga que está pago. Nunca impede a página de abrir (se o Stripe estiver em baixo, ou os pagamentos desligados, a página abre na mesma).
3. **A varredura** (`PAYMENT_SWEEP_SECONDS`, 60 s por omissão; `0` desliga): de minuto a minuto o backend pergunta ao Stripe por **todos** os pagamentos `pending` com mais de `PAYMENT_SWEEP_MIN_AGE_SECONDS` (30 s), até `PAYMENT_SWEEP_BATCH` (100) de cada vez, do mais antigo para o mais recente. Corre dentro do backend (como o envio de emails), por isso **não precisa de cron** e sobrevive a uma VPS refeita. Um pagamento abandonado deixa de ficar à espera para sempre: ao fim do prazo (mais `STRIPE_CANCEL_GRACE_SECONDS`) o PaymentIntent é cancelado e o lugar volta.

**Alerta:** `python -m app.domains.payments.status` imprime `pending`, `stuck_pending_seconds` (há quanto tempo passou o prazo do pagamento à espera mais antigo) e `refund_due`. O `scripts/export-metrics.sh` (cron de cada minuto) grava-os como `enei_payment_*` e o alerta `PaymentsStuck` dispara quando há um pagamento **mais de 10 minutos depois do prazo**, ou seja, quando nem o webhook nem a varredura o resolveram. O limite de 10 minutos pressupõe `STRIPE_CANCEL_GRACE_SECONDS` de 5 minutos ou menos (por omissão são 2); se o subires, sobe também o limite em `monitoring/alerts.yml`. A varredura só pergunta pelos pagamentos feitos com o gateway que está ativo (um pagamento de um teste ou de outro fornecedor não é consultado). Se o Stripe estiver em baixo, cada passagem regista um aviso por pagamento à espera, e um pagamento pago por um valor diferente do cobrado fica `pending` (com um erro no registo a cada passagem) até alguém o ver. Nesse caso: ver no painel do Stripe se o pagamento foi pago, `python -m app.domains.payments.reconcile` (lista o que não bate) e os registos do backend (`grep -i "payment"`).

**Comprovativos de estudante por decidir:** `python -m app.domains.students.status` imprime `waiting` (comprovativos entregues que ainda ninguém decidiu, nem o sistema nem um revisor) e `oldest_waiting_seconds` (há quanto tempo está o mais antigo). O `scripts/export-metrics.sh` grava-os como `enei_student_proofs_*` e o alerta `StudentProofsWaiting` dispara quando há um **há mais de 2 horas à espera**. Este alerta vai **só para o Discord, não para o email** (rota própria em `monitoring/alertmanager.yml.tpl`). Para os rever: `python -m app.domains.students.review list`. O limite de 2 horas está em `monitoring/alerts.yml`.

### Pagamentos Stripe que ficam à espera

O Stripe termina sozinho a espera do MB WAY. Se um pagamento Stripe continuar à espera `STRIPE_CANCEL_GRACE_SECONDS` (120 s por omissão) depois do prazo, o backend cancela o PaymentIntent no Stripe quando alguém o consulta ou quando o stock precisa do lugar: a transação passa a `expired`, o lugar liberta-se e o pagamento deixa de poder ser aprovado. Se a pessoa o aprovou nesse mesmo instante, o Stripe recusa o cancelamento (às vezes só com a mensagem «already in a terminal state», sem código): o pagamento é lido outra vez e passa a `confirmed` com o bilhete, ou, se o Stripe ainda o mostra à espera, fica como estava até à consulta seguinte. A janela real de aprovação do MB WAY só se vê com um pagamento verdadeiro: confirmar na bilheteira real que a folga está acima dela.

### Pagamento Stripe sem id (a resposta da criação perdeu-se)

Se a chamada que cria o pagamento no Stripe der tempo limite, o Stripe pode tê-lo criado na mesma e a pessoa aprová-lo, mas nós ficamos **sem o id** (a API responde `500`, a transação fica `pending` e a pessoa não pode comprar outra vez até ela acabar). Dois caminhos a recuperam sozinhos:

- **O webhook** (`payment_intent.succeeded`), se estiver registado: a referência vai nos metadados do pagamento, por isso confirma a transação e emite o bilhete, sem a pessoa fazer nada.
- **A consulta normal do estado:** uma transação Stripe sem id procura o PaymentIntent no Stripe pela referência (`metadata['reference']`), guarda o id e segue o caminho normal (confirma, ou cancela depois do prazo). A pesquisa do Stripe pode atrasar-se até cerca de um minuto, e até lá nada muda; no máximo uma pergunta por pagamento no intervalo de `PAYMENT_PROVIDER_MIN_INTERVAL_SECONDS`.

Sem nenhum dos dois, a transação só expira meia hora depois do prazo (`MBWAY_UNRESOLVED_MAX_WAIT_SECONDS`). Se nessa altura a pessoa comprou outra vez e o primeiro pagamento for aprovado, chega como `refund_due` e reembolsa-se com o comando acima.

Para ver se há lugares presos por pagamentos que ninguém acompanha (pendentes há mais de 15 minutos, quando o MB WAY dá o pagamento por expirado aos 4):

```bash
$COMPOSE exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"' <<'SQL'
SELECT reference, user_id, created_at, expires_at
FROM transactions
WHERE status = 'pending' AND expires_at < now() - interval '15 minutes'
ORDER BY expires_at;
SQL
```

Cada uma destas linhas é libertada quando alguém consulta a transação, quando a pessoa tenta comprar outra vez, ou quando outra pessoa tenta comprar uma modalidade que parece esgotada. A reconciliação periódica (#128) vai libertá-las sem esperar por ninguém.

## Dar acesso ao painel (o primeiro e os de emergência)

O acesso ao painel é por **departamento** (Presidente, Tech, Tesoureiro, Comercial, Marketing, Logística, Mesa) e vive na
tabela `staff_access`. Depois de haver alguém com Presidente ou Tech, essa pessoa dá e tira acessos no próprio painel.
O comando serve para o **primeiro** acesso e para emergências. A tabela nasce **vazia**: a migration não promove ninguém (nem as contas que já tinham o papel antigo de administrador), por isso depois do primeiro deploy ninguém entra no painel até correres o `grant` abaixo.

A conta tem de estar registada pela interface, com o **email verificado** e ativa.

Na VPS, na pasta do projeto (onde a variável `$COMPOSE` está definida), `--operator` leva o nome de quem corre o comando
(fica no registo de ações, porque o utilizador do servidor é partilhado):

```bash
$COMPOSE exec -T backend /app/.venv/bin/python -m app.domains.admin.access_cli \
  grant o-teu-email@dominio.pt tech --operator O-Teu-Nome
$COMPOSE exec -T backend /app/.venv/bin/python -m app.domains.admin.access_cli list
```

`revoke EMAIL DEPARTAMENTO --operator NOME --reason "motivo"` tira um acesso. O comando recusa deixar o evento sem
ninguém com Presidente ou Tech.

As escritas do painel só passam com um `Origin` igual a `FRONTEND_URL` (ou a um dos `CORS_ALLOW_ORIGINS`): confirma que `FRONTEND_URL` é exatamente o endereço do site, com `https://` e o mesmo `www` (ou falta de `www`) que o browser mostra.

O antigo `app.domains.users.make_admin EMAIL` continua a funcionar (dá o departamento Tech), mas está obsoleto.

## Frontend

A imagem tem duas fases: compila com `npm run build` e serve o resultado com nginx (sem root, porta 8080).

- A API fica no mesmo endereço do site (`/api`), por isso **não é preciso** configurar o endereço da API. Só se a API
  estiver noutro endereço é que se define `VITE_API_URL` no build.
- O nginx envia o `Content-Security-Policy`, o HSTS e os restantes cabeçalhos de segurança. Se o frontend passar a
  carregar mais alguma origem (mapa, vídeo, analytics), é preciso acrescentá-la ao CSP em
  `frontend/nginx.conf.template`.
- As rotas do React Router funcionam (`/login` devolve o `index.html`), mas ficheiros que não existem (`/assets/x.js`)
  devolvem `404`.
- Os links dos emails levam o token no URL (`/conta/verificar?token=...`) e a ifthenpay manda a chave anti-phishing
  no URL do callback. O log de acessos do nginx regista estes endereços com a query string trocada por
  `?[FILTRADO]`, e faz o mesmo à query string do `Referer`. As páginas `/conta/*` respondem com
  `Referrer-Policy: no-referrer`, por isso o browser nem envia o token no `Referer` (o log de erros do nginx não se pode
  mascarar). No callback, o log de erros só guarda erros críticos, para um `502` não escrever a chave.
- Retenção dos logs: o nginx escreve no stdout/stderr do contentor e o Docker guarda no máximo 3 ficheiros de 10 MB
  por contentor (`x-logging` no `docker-compose.yml`). Mantém-nos privados na mesma.
- Antes de mudar `frontend/nginx.conf.template`, corre `sh scripts/check-nginx.sh` (precisa de Docker): faz o
  `nginx -t` na imagem do Dockerfile, falha com qualquer aviso, e confirma que nenhum token nem chave chega aos logs.
  O CI do frontend corre o mesmo script.

## Ficheiros enviados (media)

O backend serve as imagens de `backend/media` (montada em `/app/media`) em `/media`. Só são servidas imagens (`.jpg`,
`.jpeg`, `.png`, `.webp`, `.gif`, `.avif`; qualquer outra extensão e ficheiros escondidos dão `404`), com
`Content-Security-Policy: sandbox`, `nosniff` e cache de um dia.

O contentor corre com o utilizador `app` (uid 10001). Hoje nada escreve nesta pasta, por isso basta ler. **Quando houver
uploads**, ou dás a pasta ao uid 10001 (`sudo chown -R 10001 backend/media`), ou passas a um volume com nome
(`media:/app/media`), que herda o dono certo. A pasta tem de sobreviver aos deploys, e entra nas cópias de segurança.

## Comprovativos de estudante

Os comprovativos de matrícula esperam decisão em `backend/private` (montada em `/app/private`), uma pasta **privada**:
não é servida pelo nginx nem pelo backend e não entra nas cópias de segurança (são dados pessoais de vida curta; o
ficheiro é apagado quando alguém decide). Tal como `media`, tem de pertencer ao uid 10001 (`sudo mkdir -p
backend/private && sudo chown -R 10001 backend/private`). Cada pedido é de, no máximo, 1 MB, e o nginx deve deixar passar
corpos desse tamanho em `POST /api/users/me/student-proof`.

A revisão dos que não passaram sozinhos faz-se no servidor:
`docker compose exec backend python -m app.domains.students.review list` (ver o README do backend). A fotografia da
lista de confiança da UE (`app/domains/students/trust/eu_qualified_seals.pem`) deve ser refeita de tempos a tempos com
`python -m app.domains.students.trust_list`.

## Limpeza de contas não verificadas

As contas que nunca confirmaram o email (e os tokens de recuperação e de sessão expirados) são apagadas por um comando
que tem de correr todos os dias. Sem ele as contas acumulam-se e quem se registou com um email que não é seu bloqueia
esse email.

No servidor, com o cron do sistema (`sudo apt-get install -y cron && sudo systemctl enable --now cron`), uma linha no
`crontab -e` do utilizador `debian`:

```

0 4 * * * cd /home/debian/enei/event-site && docker compose --env-file backend/.env --env-file tunnel.env exec -T backend /app/.venv/bin/python -m app.domains.users.cleanup >> /home/debian/enei/cleanup.log 2>&1

```

O mesmo comando apaga as restrições alimentares de quem deixou de ter bilhete com refeições e, a partir de 18/04/2027 (duas
semanas depois do evento, como diz a política de privacidade), todas. Sem o cron não são apagadas.

Para confirmar que funciona: `crontab -l`, `systemctl is-active cron`, e corre o comando uma vez à mão. Deve imprimir
`Deleted N unverified accounts older than 7 days and ...`. No dia seguinte, o `cleanup.log` tem uma linha dessas com a
data do dia. As horas do cron são as do fuso do servidor (`date`).

## Cópias de segurança

`scripts/backup.sh` guarda a base de dados (`db-<data>.dump`) e a pasta `backend/media` (`media-<data>.tar.gz`) em
`backups/`, só legíveis por quem as cria:

```bash
sh scripts/backup.sh               # ou: sh scripts/backup.sh /outra/pasta
```

- **Um backup que nunca foi restaurado não conta.** `scripts/restore.sh` restaura para uma base **nova** (recusa uma que
  já exista), por isso podes testar sem tocar na base verdadeira:
  ```bash
  sh scripts/restore.sh backups/db-AAAAMMDD-HHMMSS.dump teste_restauro
  $COMPOSE exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d teste_restauro -c "SELECT count(*) FROM users"'
  $COMPOSE exec -T postgres sh -c 'dropdb -U "$POSTGRES_USER" teste_restauro'
  ```
- Para repor a base verdadeira: pára o backend (`$COMPOSE stop backend`), apaga a base (`dropdb`) e restaura com o mesmo
  nome da base original. Em caso de dúvida, restaura para um nome novo e decide depois.
- As cópias têm dados pessoais: não as ponhas no Git nem as partilhes. Copia-as para **fora do servidor**, porque uma
  cópia no mesmo disco não protege contra a perda do disco.

## Cópias para fora da VPS

O `scripts/offsite-backup.sh` faz, por esta ordem:

1. Recusa continuar se o destino não for um remote `crypt` (cifrado). Só `BACKUP_ALLOW_PLAINTEXT=1` o contorna, e serve apenas para testes.
2. Corre o `scripts/backup.sh` (dump da base de dados e arquivo de `backend/media`).
3. Copia os `db-*.dump` e `media-*.tar.gz` para o destino `BACKUP_REMOTE`, com o `rclone`.
4. Apaga no destino as cópias com mais de 30 dias.
5. Apaga na VPS as cópias com mais de 7 dias.
6. Regista a hora em `offsite-last-success` (na pasta das cópias) e, se `BACKUP_HEARTBEAT_URL` estiver definido, avisa o serviço de monitorização. Se algum passo falhar, avisa que falhou.

Só mexe em `db-*.dump` e `media-*.tar.gz`.

### Destino cifrado

As cópias têm emails, nomes e, com pagamentos, telemóveis: não podem ir em claro para um armazenamento de terceiros. `BACKUP_REMOTE` é um remote do `rclone` do tipo `crypt`, no formato `nome-do-remote:pasta`.

Instalar o `rclone` e configurar dois remotes: o armazenamento e, por cima dele, o `crypt`:

```
rclone config        # 1) o armazenamento (por exemplo enei-storage)
                     # 2) um remote do tipo crypt (por exemplo enei-cifrado) que aponta para enei-storage:enei
chmod 600 ~/.config/rclone/rclone.conf
rclone listremotes --long   # enei-cifrado deve aparecer com o tipo crypt
```

Guarda a password e o *salt* do remote `crypt` num gestor de palavras-passe fora da VPS. Sem eles as cópias não se abrem, e quem os tiver abre-as. Nunca os ponhas no Git, em docs ou em mensagens.

### Avisar se a cópia falhar

- `BACKUP_HEARTBEAT_URL` é o endereço de um serviço com a convenção do Healthchecks (o endereço, mais `/start` e `/fail`). O serviço avisa se a cópia falhar **ou se não correr**. O endereço é um segredo: vai só no `cron` do utilizador `debian`, não no Git.
- `scripts/check-offsite-backup.sh [horas]` sai com código 1 se a última cópia externa tem mais de 26 horas (ou se nunca houve nenhuma). Corre-o na verificação final antes do evento.

### Agendar no cron

```
30 3 * * * cd /home/debian/enei/event-site && PATH=/usr/local/bin:/usr/bin:/bin BACKUP_REMOTE=enei-cifrado:enei BACKUP_HEARTBEAT_URL=https://<servico>/<id> flock -n /tmp/enei-backup.lock /bin/sh scripts/offsite-backup.sh >> /home/debian/enei/offsite-backup.log 2>&1
```

### Retenção e apagamento de contas

As cópias ficam 30 dias no destino e 7 na VPS. Quem pede para apagar a conta continua nas cópias até expirarem, e a política de privacidade tem de o dizer. O restauro tem de ser testado a partir do destino externo (`scripts/restore.sh`), e não só da cópia local.

## Email

- O envio usa uma **fila na base de dados** (tabela `email_outbox`). O pedido grava o email e responde logo; um *worker*
  (uma *thread* que arranca com o backend) envia o que está pendente a cada 5 segundos, por ordem de prioridade (ver
  «Ordem da fila e lembretes»), sem esperar entre lotes enquanto houver fila, e **repete o que falhar** com espera crescente (30 s, 2 min, 10 min, 30 min, 2 h e depois de 6 em 6 h). Por
  omissão tenta 10 vezes (cerca de 27 horas, o que cobre uma quota diária esgotada, como o limite do plano gratuito do
  fornecedor). Depois disso o email fica `failed` e o erro aparece nos logs (`gave up after`), sem o endereço completo. Um email
  na fila **sobrevive a um reinício** do backend ou a uma falha do servidor SMTP. A entrega é *pelo menos uma vez*: se o
  backend cair entre enviar e registar, o email pode seguir duas vezes.
- O corpo do email (que pode ter links de verificação ou de recuperação) é **apagado logo que o email é enviado**. As linhas
  enviadas apagam-se ao fim de 7 dias; as que falharam perdem o corpo ao fim de 1 dia (os links já expiraram) e a linha ao
  fim de 30. Tudo isto corre no comando diário da limpeza de contas.
- Ver o estado da fila (quantos pendentes, enviados e falhados, e há quanto tempo espera o pendente mais antigo):
  `docker compose --env-file backend/.env --env-file tunnel.env exec -T backend /app/.venv/bin/python -m app.core.email --status`.
  Pendentes há muito tempo, ou `failed` a crescer, são o sinal de que o envio não está a funcionar.
- Enviar à mão o que estiver pendente (por exemplo depois de corrigir o SMTP): o mesmo comando sem argumentos.
- Tentar outra vez os que desistiram (por exemplo depois de a quota do fornecedor voltar), no primeiro dia, enquanto ainda têm
  corpo: o mesmo comando com `--requeue-failed`.
- Configuração (opcional): `EMAIL_OUTBOX_WORKER` (`1` por omissão; `0` desliga o *worker*), `EMAIL_OUTBOX_POLL_SECONDS`
  (5) e `EMAIL_OUTBOX_MAX_ATTEMPTS` (10).
- Ao fazer `alembic downgrade` desta migration apaga-se a tabela, e com ela os emails que estivessem pendentes.
- O certificado do servidor SMTP é verificado. Um servidor com certificado autoassinado vai falhar.
- Em produção (desde 1/11/2026) o primeiro SMTP é o **Brevo** e o de reserva é o **Resend**:
  - **Principal, Brevo:** `SMTP_HOST=smtp-relay.brevo.com`, `SMTP_PORT=587` (STARTTLS), `SMTP_USER` o login SMTP do Brevo,
    `SMTP_PASSWORD` a chave SMTP, `EMAIL_SENDER=ENEI Faro <noreply@envio.eneiconf.pt>`. O domínio `envio.eneiconf.pt`
    está autenticado no Brevo (SPF, DKIM e DMARC); o remetente tem de ser de um domínio verificado, senão o Brevo recusa.
    Plano gratuito: 300 emails por dia (9 000 por mês). `SMTP_DAILY_LIMIT=270` (os 300 menos 30 de folga, porque o
    Alertmanager também envia pelo primeiro).
  - **Reserva, Resend:** `SMTP2_HOST=smtp.resend.com`, `SMTP2_PORT=465`, `SMTP2_USER=resend`, `SMTP2_PASSWORD` a chave de API,
    `SMTP2_EMAIL_SENDER=ENEI Faro <noreply@mail.eneiconf.pt>` (domínio `mail.eneiconf.pt` verificado no Resend).
    Plano gratuito: 100 por dia (3 000 por mês).
  - Os valores vêm dos Secrets `SMTP_*`, `SMTP2_*`, `EMAIL_SENDER`, `SMTP2_EMAIL_SENDER` e da Variable `SMTP_DAILY_LIMIT`,
    que o CD escreve no `.env` da VPS (`.github/workflows/cd.yml`). Os limites dos planos são os de 1/11/2026: confirma-os
    nos painéis antes do evento.
- Em desenvolvimento, sem `SMTP_HOST`, os emails aparecem no log do backend, com os links. Com o
  `docker-compose.dev.yml`, ficam no Mailpit em `http://localhost:8025`.

### Ordem da fila e lembretes

A fila envia um email de cada vez, por esta ordem (dentro de cada nível, o mais antigo primeiro):

1. **Bilhetes** (o primeiro envio, a varredura e o reenvio pelo painel).
2. **Conta e restantes transacionais:** verificação de conta, recuperação e alteração de palavra-passe, avisos do painel.
3. **Lembretes** (hoje o do tamanho da camisola e o das restrições alimentares).

Os lembretes têm ainda duas travas, para não gastarem a quota dos outros:

- **Limite por dia UTC**, `EMAIL_REMINDER_DAILY_LIMIT` (100 por omissão; a Variable do mesmo nome muda-o no deploy
  seguinte; `0` segura-os todos). O que passar do limite fica na fila e sai nos dias seguintes. Com o Brevo (270 usados pelo
  site) e o Resend (100), sobram pelo menos 270 envios por dia para bilhetes e contas.
- **Nunca saem pelo segundo SMTP:** se o primeiro já não tem quota nesse dia, esperam pelo dia seguinte.

A ordem vale entre os emails que estão à espera: se a quota dos dois fornecedores já se gastou, um bilhete novo espera
como os outros.

O `--status` mostra `reminders_pending` e `reminders_sent_today`; o `oldest_pending_seconds` (e o alerta que o usa) não
conta os lembretes, que podem esperar de propósito. A tabela `email_reminders` guarda quando cada pessoa foi lembrada de
cada assunto (quando o email saiu).

### SMTP de reserva

Os planos gratuitos (o do Brevo, com 300 por dia, e o do Resend, com 100) enviam poucas centenas de emails por dia, menos do que o primeiro dia de
vendas precisa. Com `SMTP2_HOST` definido há um **segundo servidor SMTP** que só envia quando o primeiro não consegue:

- **Quota do primeiro esgotada:** quando o primeiro dá uma recusa **permanente (5xx)** que fala da quota do dia
  (`quota`, `daily`, `per day`, `5.4.5`), ou chega a `SMTP_DAILY_LIMIT` envios no dia, **todos os emails seguem pelo
  segundo até à meia-noite UTC** (1 h da manhã em Portugal no verão, meia-noite no inverno). No dia UTC seguinte volta ao primeiro.
  Põe em `SMTP_DAILY_LIMIT` o limite diário do plano do primeiro, para passar ao segundo antes de o fornecedor
  começar a recusar; com `0` (por omissão) só a recusa do fornecedor faz a troca. **Define-o em produção:** a deteção
  pela resposta depende do texto de cada fornecedor.
- **Falha do servidor** (não responde, *timeout*, login recusado, outro erro) e **qualquer recusa temporária (4xx)**,
  mesmo de limite (`421 rate limited`, `454 too many login attempts`): **só esse email** segue pelo segundo; o seguinte
  volta a tentar o primeiro. O mesmo para recusas permanentes que não são do dia (`554 sender reputation limit`,
  `552 message size`, `552 mailbox over quota`).
- **Destinatário recusado** de forma permanente (`550 User unknown`, endereço inválido, caixa cheia): **nunca** vai
  para o segundo, que o recusaria igual e gastava-lhe a quota, e **nunca** marca o dia, seja qual for o texto. O email
  fica na fila e é repetido como antes. Uma recusa temporária (4xx) do destinatário conta como falha do servidor.
- Se os dois falharem, o email fica na fila e é repetido com a espera habitual.
- A contagem de cada dia está na tabela `email_transport_usage`, partilhada por todos os *workers*: dois processos
  nunca passam juntos o `SMTP_DAILY_LIMIT`. As contagens apagam-se ao fim de 30 dias, no comando diário da limpeza.
- **Avisos:** nos logs aparece `Primary SMTP is out for today ... the fallback SMTP sends until midnight UTC` (uma vez por
  dia e processo) e `Primary SMTP failed for the email to a***@dominio ...` em cada falha do servidor. O `--status` da
  fila mostra `primary_sent_today`, `primary_exhausted_today` e `fallback_sent_today`, e acaba com uma linha
  `WARNING: the fallback SMTP sent N emails today` sempre que o segundo enviou nesse dia.
- O email do bilhete sai **igual** pelos dois servidores (o mesmo `multipart/related` com o QR). Só muda o remetente
  se definires `SMTP2_EMAIL_SENDER`: vazio usa o `EMAIL_SENDER`, que tem de estar verificado nos dois fornecedores.
- Variáveis: `SMTP2_HOST`, `SMTP2_PORT` (587), `SMTP2_USER`, `SMTP2_PASSWORD`, `SMTP2_SECURITY` (`auto`; `none` é
  recusado em produção; em produção, com `SMTP2_HOST`, o arranque falha sem `SMTP2_USER` e `SMTP2_PASSWORD`), `SMTP2_EMAIL_SENDER` e `SMTP_DAILY_LIMIT` (0). O `SMTP_TIMEOUT_SECONDS` vale para os dois.
- Ao fazer `alembic downgrade` desta migration apaga-se a tabela das contagens: nesse dia o primeiro volta a ser
  tentado até recusar outra vez.


## Verificar um deploy

1. No GitHub, em Actions, o "CD" fica verde e o log tem `backend OK`.
2. Na VPS:
   ```bash
   $COMPOSE ps                                                   # tudo "running", backend "healthy"
   $COMPOSE exec -T backend id                                   # uid=10001(app)
   $COMPOSE logs backend 2>&1 | grep -E "Traceback|ERROR"        # sem resultados
   ```
3. De fora: `https://<site>/api/health` responde `200` (`{"status":"OK"}`), `https://<site>/api/health/ready` também
   (confirma a base de dados), e `curl -sI https://<site>/` mostra `Strict-Transport-Security` e
   `Content-Security-Policy`.
4. Regista uma conta de teste: o email chega e o link verifica-a (ver `docs/api-auth.md`).

## Antes do evento

- [ ] `JWT_SECRET_KEY`, password da base de dados e SMTP novos (não os do repositório), `ENVIRONMENT=prod`,
  `DEBUG=false`.
- [ ] `FRONTEND_URL` e `CORS_ALLOW_ORIGINS` com o endereço final em `https`, e o túnel a apontar para
  `http://frontend:8080`.
- [ ] Sem o aviso `FORWARDED_ALLOW_IPS` no log do arranque.
- [ ] Base de dados sem porta pública (só `127.0.0.1`).
- [ ] Limpeza diária no cron e confirmada.
- [ ] Reembolso automático dos `refund_due` no cron (de 5 em 5 minutos) e confirmado; alguém olha para o `refund.log`.
- [ ] **Chave real do Stripe** (`sk_live_…`) e `STRIPE_ALLOW_TEST_KEY` apagada; `stripe_check` sem problemas; o log do arranque diz «Stripe payments run with a live key».
- [ ] Bilheteira aberta: `PAYMENTS_MODE=live` (ou `simulated` se for de propósito) e os preços definidos com `set_price`.
- [ ] Cópias de segurança agendadas, guardadas fora do servidor, e um restauro testado.
- [ ] Limites dos planos de email (Brevo e Resend) confirmados para o número de inscrições esperado.
- [ ] SMTP de reserva (`SMTP2_*`) configurado, com o `EMAIL_SENDER` verificado nos dois fornecedores, e
  `SMTP_DAILY_LIMIT` igual ao limite diário do plano do primeiro.
- [ ] Muita gente na mesma rede (campus, recinto do evento): cada IP partilhado conta como uma só pessoa. O login por IP
  fica em 60 por minuto por omissão: cada tentativa gasta 0,2 a 0,3 s de CPU de `bcrypt` e a VPS tem 2 vCPU, por isso
  300 por minuto de um só IP ocupariam mais de um núcleo (`scripts/loadtest/RESULTADOS.md` mede que 300 pessoas atrás do
  mesmo IP entram no mesmo minuto com 300). As leituras de `/api/payment/tiers` ficam em 1500 por minuto por IP (cada
  uma custa cerca de 10 ms). Se no dia for preciso mais login por IP, sobe-o com a Variable
  `RATE_LIMIT_LOGIN_PER_IP_PER_MINUTE` (por exemplo 300). Para mudar o do login, cria a Variable `RATE_LIMIT_LOGIN_PER_IP_PER_MINUTE` (Settings → Secrets and
  variables → Actions → Variables) e faz deploy; para voltar ao valor do código, apaga-a. O limite por conta (5 por
  minuto por email e IP) não muda com isto. Por omissão (9/11/2026, depois de se ver que a rede da universidade sai por um só IP):
  registos 30 por minuto por IP (`RATE_LIMIT_REGISTER_PER_MINUTE`), reenvios e recuperações de palavra-passe 30 por minuto por IP
  (`RATE_LIMIT_EMAIL_PER_IP_PER_MINUTE`), leituras de `/api/payment/tiers` 1500 por minuto por IP e comprovativos de estudante
  200 por hora por IP (`RATE_LIMIT_STUDENT_PROOF_PER_IP_PER_HOUR`). Há ainda um teto para todos os IPs juntos no registo (`RATE_LIMIT_REGISTER_GLOBAL_PER_MINUTE`, 300 por minuto): cada registo gasta cerca de 0,2 s de CPU de `bcrypt`, e muitos IPs a 30 por minuto cada um podiam saturar a VPS; passado o teto o registo responde 429 e o login, as modalidades e os pagamentos continuam a funcionar. Só conta o que o limite por IP deixou passar. Os limites por conta e por email não mudam.
- [ ] Teste de carga repetido numa VPS de staging com base própria (nunca na produção, que partilha a base com o
  staging): `scripts/loadtest/README.md`. Os números de referência foram medidos num portátil e não na VPS.
- [ ] Um só processo do uvicorn (o `CMD` do `Dockerfile`): o registo do SSE e a reconciliação estão em memória. Mais
  processos só depois de passar o SSE para `LISTEN/NOTIFY`.
- [ ] Uma regra de limite de pedidos na Cloudflare para `/api/auth/*`, como segunda barreira à frente do servidor.

## Reverter um deploy

1. **O código:** reverte o merge em `main` (`git revert` num Pull Request para a `main`). O CI e o CD voltam a pôr a
   versão anterior no ar. Só uses "Run workflow" a partir de um ramo que tenha a versão atual do `cd.yml`: um ramo antigo
   corre o `cd.yml` dele, sem as verificações antes do `down`.
2. **A base de dados:** como as migrations têm de ser compatíveis com o código anterior, normalmente não é preciso
   desfazê-las. Se for mesmo preciso, pára o backend e desce uma migration antes de pores o código antigo:
   ```bash
   $COMPOSE stop backend
   $COMPOSE run --rm --no-deps --entrypoint /app/.venv/bin/alembic backend downgrade -1
   ```
3. Em caso de dúvida sobre os dados, restaura a cópia de segurança feita antes do deploy (ver "Cópias de segurança").

Nunca cancele um deploy a meio depois de aparecer `Removed`: o site fica em baixo até outro deploy acabar.
