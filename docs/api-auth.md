# API de autenticação

Contrato dos endpoints de autenticação para quem desenvolve o frontend. O prefixo de todos os caminhos é `/api`. Os
corpos dos pedidos e das respostas são JSON.

## Regras gerais

- **Sessão:** o login devolve o cookie `__Host-access_token` (`HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`, sem
  `Domain`). O JavaScript não o consegue ler. Para saber se há sessão, chama `GET /api/auth/me`. Nunca leias nem
  escrevas o cookie à mão.
- **Quando a sessão termina:** ao expirar (60 minutos, ou 7 dias com `remember_me`, por omissão), no logout desse
  dispositivo, e em todos os outros dispositivos quando a password é mudada ou reposta. Nesses casos a API responde`401`
  e o frontend deve levar o utilizador ao login.
- **O site e a API ficam no mesmo endereço** (`/api/...` no mesmo domínio do site). Por isso usa caminhos relativos
  (`fetch('/api/auth/me')`), o browser envia o cookie sozinho e não há CORS. Só se a API estiver noutro endereço é que é
  preciso `credentials: 'include'` (e a origem do site tem de estar em `CORS_ALLOW_ORIGINS`).
- **Em desenvolvimento**, o cookie é `Secure`. Para testar o login no browser, abre o site completo em
  `http://localhost:8080` (ver o README da raiz); o Edge aceita cookies `Secure` em `localhost` (testado; o Chrome usa o
  mesmo motor, e o Firefox não foi testado). O `npm run dev` (porta 5173) é outro endereço e não encaminha `/api`.
- **Cache:** as respostas de `/api/auth/*` levam `Cache-Control: no-store`.
- **Erros:** quase todos têm o formato `{"detail": "mensagem"}`. Os erros de validação (422) têm uma lista (ver abaixo).

## Endpoints

### `POST /api/auth/register`

Cria uma conta e envia o email de verificação. Se o email já foi registado mas **nunca foi verificado**, a conta passa
para quem se regista agora (novo nome, nova password e novo email de verificação) e a resposta é igual à de uma conta
nova. Uma conta já verificada nunca é substituída.

|          |                                                                                                                                                                                                                           |
|----------|---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Corpo    | `name`, `email`, `password`, `accept_terms`                                                                                                                                                                               |
| Termos   | `accept_terms` tem de ser `true`; caso contrário a API responde `422`. O registo guarda `terms_accepted_at` (data/hora) e `term_version` da versão aceita. |
| Nome     | 1 a 255 caracteres, cortado nas pontas, com pelo menos uma letra. Sem caracteres de controlo, invisíveis (por exemplo zero-width), `<` ou `>`.                                                                            |
| Email    | só caracteres ASCII. É guardado em minúsculas (`Ana@Example.com` e `ana@example.com` são a mesma conta).                                                                                                                  |
| Password | 8 a 200 caracteres, com pelo menos uma maiúscula, um dígito e um símbolo, e no máximo 72 bytes. Um símbolo é **qualquer carácter que não seja `A-Z`, `a-z` ou `0-9`**: o espaço e as letras com acento (`é`, `ç`) contam. |
| `201` | `{"id", "name", "email", "role", "is_verified", "student_verification_status"}` (`role` é `user` ou `admin`; `student_verification_status` é `none`, `submitted`, `verified` ou `rejected` e fica `verified` quando o domínio do email está em `STUDENT_EMAIL_DOMAINS`) |
| `409` | `A user with this email already exists` (só se a conta já está verificada). Revela que o email já tem conta. |
| `422` | corpo inválido (ver os códigos abaixo) |
| `429` | demasiados registos deste IP |

### `POST /api/auth/verify-email`

|       |                                                                                                                                                                                                                      |
|-------|----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Corpo | `token` (o `token` do link do email, que vale 30 minutos)                                                                                                                                                            |
| `200` | `{"message": "Email verified successfully"}` (também se a conta já estava verificada, desde que a password não tenha mudado desde o email)                                                                           |
| `400` | `Verification token has expired` ou `Invalid verification token`. O token está ligado à password da conta: se a conta foi substituída ou a password mudou, o link antigo deixa de funcionar e é preciso pedir outro. |
| `429` | demasiadas tentativas deste IP                                                                                                                                                                                       |

### `POST /api/auth/resend-verification-email`

|       |                                                                                                                                                                                                                    |
|-------|--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Corpo | `email`                                                                                                                                                                                                            |
| `200` | sempre `{"message": "If an account is awaiting verification, a verification email has been sent."}`, exista a conta ou não, e esteja verificada ou não (só envia email se a conta existir e estiver por verificar) |
| `429` | limite por email ou por IP                                                                                                                                                                                         |

### `POST /api/auth/login`

|       |                                                                                                                                              |
|-------|----------------------------------------------------------------------------------------------------------------------------------------------|
| Corpo | `email` (não distingue maiúsculas), `password` (1 a 200 caracteres, sem as regras do registo), `remember_me` (opcional, por omissão `false`) |
| `200` | `{"message": "Login successful"}` e o cookie de sessão (60 minutos, ou 7 dias com `remember_me`)                                             |
| `401` | `Invalid email or password` (a mesma mensagem para email desconhecido, password errada e conta inativa)                                      |
| `403` | `Please verify your email address to continue.` (password certa, email por verificar)                                                        |
| `429` | demasiadas tentativas                                                                                                                        |

### `POST /api/auth/logout`

|       |                                                                                                                                                                                                                     |
|-------|---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| `200` | `{"message": "Logout successful"}`, o cookie apagado no browser e o token revogado (mesmo que alguém o tenha copiado, deixa de funcionar). Só termina a sessão deste dispositivo. Responde `200` também sem sessão. |

### `GET /api/auth/me`

Precisa de sessão.

| | |
| --- | --- |
| `200` | `{"id", "name", "email", "role", "is_verified", "student_verification_status"}` |
| `401` | qualquer problema com a sessão. O `detail` diz qual: `Not authenticated. Missing access token cookie.` (sem cookie), `Token has expired.`, `Invalid token.`, `Token has been revoked.` (sessão terminada), `User not found` (conta apagada) ou `Inactive user`. O frontend só precisa de olhar para o `401` e levar o utilizador ao login. |
| `403` | `Please verify your email address to continue.`                                                                                                                                                                                                                                                                                            |

### `GET /api/users/me`

Precisa de sessão. Devolve o perfil do utilizador autenticado, igual ao `/api/auth/me` mas com o `qr_code` do bilhete
emitido (o payload assinado `ENEI27.<id>.<nonce>.<assinatura>`, sem dados pessoais). `qr_code` é `null` enquanto não
houver um pagamento confirmado.

Se a pessoa tem um pagamento à espera, esta chamada pergunta ao fornecedor pelo estado real (no máximo uma vez a cada `PAYMENT_PROVIDER_MIN_INTERVAL_SECONDS`) e grava-o: quem saiu da página de espera vê o bilhete assim que o fornecedor o der como pago, sem depender do webhook. Se o fornecedor não responder, ou os pagamentos estiverem desligados, a chamada responde na mesma, com o pagamento ainda à espera.

| | |
| --- | --- |
| `200` | `{"id", "name", "email", "role", "is_verified", "student_verification_status", "institution", "course", "qr_code", "ticket", "pending_payment", "refund_due"}` (ver abaixo) |
| `401` | sem sessão válida (o mesmo que `/api/auth/me`) |
| `403` | email por verificar |

Os três campos novos descrevem a compra da pessoa e são `null` quando não se aplicam:

| Campo | Conteúdo |
| --- | --- |
| `ticket` | o bilhete ativo: `reference`, `tier`, `tier_name` (a modalidade comprada, tal como estava no pagamento), `holder_name`, `paid_at` e a camisola: `shirt_applies` (só as modalidades de estudante levam), `shirt_size` (`XS` a `XXL`, ou `null` enquanto a pessoa não o disser), `shirt_can_change` (a data ainda não passou) e `shirt_change_until` (`null` sem camisola). Nunca um bilhete cancelado |
| `pending_payment` | o pagamento à espera (ainda não terminado pelo MB WAY, mesmo depois do prazo): `reference`, `tier`, `tier_name`, `amount_cents`, `expires_at`. Serve para **retomar** o ecrã de espera depois de um refresh ou de uma sessão nova, sem guardar a referência no browser |
| `refund_due` | um pagamento recebido a que não se pôde dar bilhete e que vai ser reembolsado: `reference`, `amount_cents` |

### `POST /api/users/me/student-proof`

Precisa de sessão com o email verificado. Para quem **não tem email de aluno**: envia o comprovativo de matrícula,
assinado digitalmente pela instituição, e a conta passa a estudante. Corpo `multipart/form-data` com o campo `file`.

| | |
| --- | --- |
| Ficheiro | PDF, JPG ou PNG, até 1 MB (`STUDENT_PROOF_MAX_BYTES`). O tipo vê-se pelos primeiros bytes; o nome e o `Content-Type` enviados são ignorados |
| `201` | `{"status": "verified"}` se a pré-validação passou toda (aprovado na hora) ou `{"status": "submitted"}` se ficou à espera de uma pessoa |
| `409` | a conta já é de estudante, ou já tem um comprovativo à espera (um ativo por pessoa) |
| `413` | ficheiro com mais de 1 MB |
| `415` | não é PDF, JPG nem PNG |
| `422` | ficheiro vazio ou em falta |
| `429` | limite de pedidos (por conta e por IP, por hora) |

`student_verification_status` em `GET /api/users/me` e `/api/auth/me`:

| Estado | Significado |
| --- | --- |
| `none` | nunca enviou comprovativo (era `pending` antes; o frontend deve tratar `pending` como `none`) |
| `submitted` | à espera de revisão; pode mudar para `verified` ou `rejected` |
| `verified` | pode comprar bilhetes de estudante |
| `rejected` | o comprovativo foi recusado; pode enviar outro |

Só aprova sozinho se **tudo** passar: assinatura íntegra (o PDF não foi alterado depois de assinado), selo eletrónico
qualificado (cadeia até à lista de confiança da UE), NIPC do selo já conhecido de uma instituição, nome da conta no
documento, ano letivo atual (`2026/2027`, `2026/27`, `2026-2027`) e o mesmo ficheiro nunca verificou outra conta.
Imagens, PDFs sem selo qualificado (por exemplo, instituições com código de validação e captcha) e NIPC novos vão
sempre para revisão manual (`python -m app.domains.students.review`, ver o README do backend). O ficheiro é apagado
logo que há decisão; fica só o hash.

### `PUT /api/users/me/shirt-size`

Precisa de sessão. Dá ou muda o tamanho da camisola do bilhete **ativo e pago** de uma modalidade de estudante.

|       |       |
|-------|-------|
| Corpo | `{"shirt_size": "XS" \| "S" \| "M" \| "L" \| "XL" \| "XXL"}`, tal e qual; mais nenhum campo |
| `200` | o bilhete, como em `ticket` de `GET /api/users/me` |
| `401` | sem sessão válida |
| `403` | email por verificar |
| `404` | sem bilhete pago com camisola (sem bilhete, pagamento ainda à espera, bilhete cancelado ou modalidade que não é de estudante) |
| `409` | passou a data limite (a do painel ou, sem ela, `SHIRT_SIZE_CHANGE_UNTIL`) |
| `422` | tamanho inválido ou em falta |

### `GET`, `PUT` e `DELETE /api/users/me/dietary`

Restrições alimentares da própria pessoa. Podem ser dados de saúde: ficam numa tabela à parte, só com consentimento, e não vêm em `GET /api/users/me`. Precisam de sessão com o email verificado.

|       |       |
|-------|-------|
| `GET` | `{"applies", "can_change", "change_until", "preferences"}`. `applies`: há um bilhete pago com refeições (`refeicoes`, `completo`, `geral_refeicoes`) |
| Corpo do `PUT` | `{"vegetarian", "vegan", "gluten_free", "lactose_free", "other", "consent": true}`; pelo menos uma opção ou texto em `other` (uma linha, até 200 caracteres) |
| `200` | como o `GET` |
| `204` | `DELETE`: apaga, também depois da data limite e sem bilhete |
| `404` | `PUT` sem bilhete pago com refeições |
| `409` | passou a data `dietary_closes_at` (muda-se no painel, ver `api-admin.md`) |
| `422` | sem `consent`, sem nada escolhido, texto longo demais ou campos a mais |

O comando diário de limpeza (`deploy.md`) apaga as de quem deixou de ter bilhete com refeições e, a partir de 18/04/2027, todas.

### `PUT /api/users/me`

Precisa de sessão. Atualiza o `name`, `institution` e `course` do próprio utilizador e devolve o perfil atualizado.

|          |                                                                                                                                              |
|----------|----------------------------------------------------------------------------------------------------------------------------------------------|
| Corpo    | `name`, `institution`, `course`, todos opcionais                                                                                             |
| Omitido  | um campo que não vem no corpo **não muda**                                                                                                   |
| `null`   | `name: null` é ignorado (o nome nunca fica vazio); `institution: null` e `course: null` **apagam** o valor                                   |
| Nome     | as mesmas regras do registo                                                                                                                  |
| Listas   | `institution` e `course` só aceitam os valores das listas fechadas do backend; outro valor dá `422` com `loc` `["body", "<campo>"]`          |
| Email    | não se altera por aqui: se vier no corpo, é ignorado                                                                                               |
| `200`    | `{"id", "name", "email", "role", "is_verified", "student_verification_status", "institution", "course"}` (sem `qr_code`, `ticket`, `pending_payment` nem `refund_due`: para esses, `GET /api/users/me`) |
| `401`    | sem sessão válida                                                                                                                            |
| `403`    | email por verificar                                                                                                                          |
| `422`    | valor inválido                                                                                                                               |

### `POST /api/auth/forgot-password`

|       |                                                                                                                                      |
|-------|--------------------------------------------------------------------------------------------------------------------------------------|
| Corpo | `email`                                                                                                                              |
| `200` | sempre `{"message": "If the email exists in our system, you will receive a password recovery link shortly."}`, exista a conta ou não |
| `429` | limite por email ou por IP                                                                                                           |

O link do email de recuperação vale 15 minutos e só funciona uma vez. Pedir outro link não invalida o anterior, mas
assim que um dos links é usado, todos os outros deixam de funcionar. Também é enviado a contas que ainda não verificaram
o email.

### `PUT /api/auth/password`

Muda a password de quem tem sessão. Envia um email a avisar que a password mudou. **Termina as sessões dos outros
dispositivos**; este dispositivo continua com sessão, com um cookie novo que dura o que restava à sessão (no mínimo 1
minuto). **Fecha também os links de recuperação já pedidos**: um link enviado antes da mudança responde
`Password reset token has already been used`. Um link pedido depois da mudança funciona normalmente.

|       |                                                                                                          |
|-------|----------------------------------------------------------------------------------------------------------|
| Corpo | `current_password` (8 a 200 caracteres, sem as regras do registo), `new_password` (as regras do registo) |
| `200` | `{"message": "Password changed successfully"}`                                                           |
| `400` | `Your new password must be different from your current password`                                         |
| `401` | `Current password is incorrect`, ou sem sessão                                                           |
| `403` | email por verificar                                                                                      |
| `422` | `current_password` com menos de 8 caracteres, ou `new_password` que não cumpre as regras                 |
| `429` | 2 pedidos por 15 minutos (contam todos, certos ou errados)                                               |

### `POST /api/auth/reset-password`

Repõe a password com o `token` do email de recuperação. Envia um email a avisar que a password mudou. **Termina as
sessões de todos os dispositivos** e não inicia sessão: o utilizador tem de fazer login a seguir. Se a conta ainda não
estava verificada, **fica verificada** (o link chegou ao email dela).

|       |                                                                                                                                                                                       |
|-------|---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Corpo | `token` (1 a 2048 caracteres), `new_password` (as regras do registo)                                                                                                                  |
| `200` | `{"message": "Password reset successfully"}`                                                                                                                                          |
| `400` | `Password reset token has expired`, `Invalid password reset token`, `Password reset token has already been used`, ou `Your new password must be different from your current password` |
| `422` | corpo inválido                                                                                                                                                                        |
| `429` | demasiadas tentativas deste IP                                                                                                                                                        |

## Erros de validação (422)

Cada erro tem `type`, `loc` e `msg`. Nunca repete o valor enviado. Os erros do nome e da password trazem `ctx.rules` com
**todas** as regras de conteúdo que falharam, para o frontend mostrar mensagens claras:

```json
{
  "detail": [
    {
      "type": "password_invalid",
      "loc": [
        "body",
        "password"
      ],
      "msg": "Password does not meet the requirements",
      "ctx": {
        "rules": [
          "missing_uppercase",
          "missing_digit"
        ]
      }
    }
  ]
}
```

| `type`             | `ctx.rules` possíveis                                              |
|--------------------|--------------------------------------------------------------------|
| `password_invalid` | `too_long`, `missing_uppercase`, `missing_digit`, `missing_symbol` |
| `name_invalid`     | `blank`, `invalid_characters`, `no_letter`                         |
| `email_not_ascii`  | (sem `ctx`)                                                        |

O comprimento tem erros próprios, do pydantic, **sem `ctx`**: uma password com menos de 8 ou mais de 200 caracteres dá
`string_too_short` ou `string_too_long`, e só quando o comprimento está certo é que aparecem as regras de
`password_invalid` (por isso uma password curta nunca vem com `missing_uppercase` e semelhantes). O mesmo vale para o
nome (`string_too_long` acima de 255) e para `current_password`.

No campo `accept_terms`, se for omitido, o pydantic devolve o tipo `missing` (`Field required`). Se for enviado
explicitamente como `false`, devolve `value_error` com a mensagem
`"Value error, You must accept the terms and conditions"`. O resto são os tipos normais do pydantic (`missing`, ...).

## Respostas comuns

| Código | Quando                     | Corpo                                                                                                           |
|--------|----------------------------|-----------------------------------------------------------------------------------------------------------------|
| `413`  | corpo maior que 1 MB       | `{"detail": "Request body too large"}`                                                                          |
| `422`  | campo em falta ou inválido | `{"detail": [{"type", "loc", "msg"}]}`. Nunca repete o valor enviado.                                           |
| `429`  | limite de pedidos          | `{"detail": "Too many requests. Try again later."}` e o cabeçalho `Retry-After` (segundos)                      |
| `500`  | erro inesperado            | `{"detail": "Internal Server Error"}`                                                                           |
| `503`  | base de dados indisponível | `{"detail": "Service temporarily unavailable"}` (em `/api/health/ready` é `{"detail": "Database unavailable"}`) |

Mostra ao utilizador o tempo do `Retry-After` quando receberes um 429.

## Limites de pedidos

Cada limite é uma janela fixa que começa no primeiro pedido (a contagem recomeça quando a janela acaba), e os pedidos
bloqueados também contam. Os valores mudam com as variáveis `RATE_LIMIT_*` (ver o README do backend).

| Endpoint                                   | Limite                                                                     |
|--------------------------------------------|----------------------------------------------------------------------------|
| login                                      | 5 por minuto por email e IP, 20 por minuto por email, 60 por minuto por IP |
| register                                   | 2 por minuto por IP                                                        |
| resend-verification-email, forgot-password | 1 por minuto e 5 por hora por email, 10 por minuto por IP                  |
| PUT password                               | 2 por 15 minutos por utilizador                                            |
| verify-email, reset-password               | 20 por minuto por IP                                                       |

O limite por IP é generoso porque um campus ou o recinto do evento partilham poucos IPs: 300 pessoas a entrar no mesmo
minuto a partir de 5 IPs passam. Quem trava as tentativas contra uma conta é o limite por email e IP. Em produção, o
limite por IP muda com a Variable `RATE_LIMIT_LOGIN_PER_IP_PER_MINUTE` (ver `docs/deploy.md`).

## Registo de eventos

O backend escreve no log (logger `app.auth.events`, nível `INFO`) uma linha por evento de autenticação:

```
auth_event=login_failed user_id=42 ip_hash=5562044bd66b6e87 detail=invalid_credentials
```

| `auth_event`       | Quando                                    | `detail`                                         |
|--------------------|-------------------------------------------|--------------------------------------------------|
| `login_succeeded`  | login com sucesso                         | `-`                                              |
| `login_failed`     | `401` ou `403` do login                   | `invalid_credentials` ou `email_not_verified`    |
| `password_changed` | `PUT password` ou `reset-password` com `200` | `change` ou `reset`                           |

`user_id` é `-` quando o email não tem conta. `ip_hash` são os primeiros 16 caracteres de um HMAC-SHA256 do IP com uma
chave derivada do `JWT_SECRET_KEY`: o mesmo IP dá sempre o mesmo valor (dá para ver ataques), mas não se recupera o IP
sem a chave. A linha **nunca** tem o email, a password, o token nem o IP. Os pedidos bloqueados pelo limite (`429`) não
geram evento.

## O que as mensagens de erro revelam

Revisto na #166. Só estas respostas distinguem casos, e de propósito:

- `409` do registo diz que o email já tem conta verificada (sem isso ninguém percebe porque não se consegue registar).
  O limite de 2 registos por minuto por IP trava quem queira usá-lo para listar contas.
- `403` do login (email por verificar) só aparece com a password certa.
- Os `401` de sessão (`User not found`, `Inactive user`, `Token has been revoked.`) só aparecem a quem já tem um token
  assinado por nós.
- Os `400` do `reset-password` só aparecem a quem tem um link válido, que chegou ao email da conta. O
  `Your new password must be different...` confirma a password atual a quem tem o link; fica, porque quem tem o link já
  pode mudar a password, e o pedido está limitado a 20 por minuto por IP.

Tudo o resto responde igual para contas que existem e que não existem: o login (`Invalid email or password` para email
desconhecido, password errada e conta inativa, com uma verificação de `bcrypt` em todos os casos), o
`forgot-password`, o `resend-verification-email` e os `429`. Os `422` não repetem o valor enviado (no email, o `msg`
pode citar o carácter inválido, nunca o endereço). Os logs não têm emails (`mask_email`) nem os parâmetros das
consultas SQL (`hide_parameters`).

## Links dos emails

O email de verificação aponta para `{FRONTEND_URL}/conta/verificar?token=...` e o de recuperação para
`{FRONTEND_URL}/conta/redefinir?token=...`, que são os caminhos do design. **O frontend tem de ter estas duas páginas**:
lêem o `token` do endereço e chamam `verify-email` e `reset-password`. Os caminhos mudam com `FRONTEND_VERIFY_PATH` e
`FRONTEND_RESET_PATH`.

## Saúde

- `GET /api/health`: o processo está vivo (`{"status": "OK"}`, não toca na base de dados).
- `GET /api/health/ready`: a base de dados responde (`{"status": "OK"}`, ou `503` se não).
