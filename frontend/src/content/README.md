# Conteúdo da Agenda

O programa muda-se **no painel** (`/admin/agenda`), sem deploy. Ver `docs/api-admin.md` («Agenda»).

`agenda.ts` tem os tipos, as funções da página e a **cópia que vai no site**, mostrada só quando a API falha
(é o programa que foi importado para o painel). Editá-lo não muda o site.

## O botão de inscrição, compra… (por ligar)

Cada cartão tem no canto inferior direito um espaço para uma ação. A página aceita `renderAction(item)`, que devolve o botão desse item (ou nada):

```tsx
<Agenda renderAction={(item) => (item.category === 'workshops' ? <button className="ag-action">Inscrever-me</button> : null)} />
```

Por omissão, só as atividades marcadas como pagas à parte têm botão (por agora indisponível). O botão `.ag-action` é o antigo «Ver mais» (contorno azul sobre fundo azul transparente, 38 px de altura). O pé de todos os cartões reserva a altura de um botão, por isso os cartões com e sem botão têm o mesmo tamanho.

## Os testes

`agenda.test.ts` (a cópia e as funções), `agenda-desenho.test.tsx` (a página), `agenda-dados.test.tsx` e
`agenda-api.test.tsx` (o programa vindo da API).

```
cd frontend
npx vitest run src/content src/pages/agenda
```
