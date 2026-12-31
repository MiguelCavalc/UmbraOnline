<div align="center">
  <img src="Favicon.png" width="140" alt="Logo do UmbraVTT">

  # UmbraVTT Online

  **Uma mesa virtual online para campanhas de RPG, criada para manter mestres e jogadores conectados em tempo real.**

  Construído como uma aplicação web leve, o UmbraVTT combina mapas, tokens, névoa de guerra, visão dinâmica e ferramentas de combate em uma interface pensada para experiências narrativas e investigativas.
</div>

## Sobre o projeto

O **UmbraVTT Online** é uma plataforma de tabletop virtual onde o Mestre cria campanhas, cenas e mapas, enquanto os jogadores entram por um código de sala e participam da mesa em tempo real.

Além de mover personagens pelo tabuleiro, o projeto oferece recursos voltados para o controle da exploração: paredes e portas alteram a linha de visão, tokens aliados podem ter visão de 360° e inimigos podem possuir cones de visão direcionais.

## Recursos

- **Salas online por código** — jogadores entram com um código curto e um apelido.
- **Contas para Mestres** — login, cadastro e gerenciamento das campanhas.
- **Cenas personalizáveis** — múltiplos mapas, grades, metadados e configurações de névoa.
- **Tokens configuráveis** — nome, cor, escala, proprietário, silhueta e direção.
- **Névoa de guerra dinâmica** — áreas exploradas, reset de névoa e visão limitada por paredes e portas.
- **Campo de visão** — visão 360° para aliados e cones direcionais para inimigos.
- **Parede, portas e colisões visuais** — ferramentas para montar ambientes e controlar o acesso entre áreas.
- **Rastreador de iniciativa** — controle dos turnos e ordenação de combatentes.
- **Rolador de dados** — suporte a expressões como `1d20+5`, `3d6` e dados rápidos.
- **Pings e régua** — sinalização no mapa e medição de distância em metros e quadrados.
- **Bundles de personagens** — grupos reutilizáveis de tokens criados pelo Mestre.
- **Sincronização em tempo real** — movimentação, cenas, tokens, iniciativa, dados e presença dos participantes.
- **Backup da campanha** — importação e exportação de dados em formato JSON.
- **Upload de imagens** — mapas e silhuetas convertidas e armazenadas como WebP.
- **Modo de pré-visualização** — o Mestre pode conferir a mesa como um jogador.
- **Cena demo** — uma Mansão Sombria pronta para testar o sistema.

## Como usar

### Como Mestre

1. Abra a aba **Acesso do Mestre**.
2. Entre ou crie uma conta.
3. Dê um nome à campanha e crie uma sala.
4. Use o código exibido no topo da mesa para convidar os jogadores.
5. Configure cenas, tokens, paredes, portas e névoa enquanto a mesa é sincronizada.

### Como jogador

1. Abra a aba **Entrar como Jogador**.
2. Informe o código da sala.
3. Escolha seu apelido.
4. Entre na mesa e controle os tokens associados ao seu jogador.

## Tecnologias

| Tecnologia | Uso |
| --- | --- |
| HTML5 Canvas | Renderização do mapa, névoa, campos de visão e tokens |
| JavaScript | Interface, estado da aplicação e interações em tempo real |
| CSS3 | Interface responsiva em tema escuro |
| Supabase Auth | Login do Mestre e autenticação anônima dos jogadores |
| Supabase Database | Salas, cenas, membros, tokens, iniciativa e bundles |
| Supabase Realtime | Presença, broadcasts e sincronização por PostgreSQL |
| Supabase Storage | Upload e armazenamento de mapas e silhuetas |

## Executando localmente

O projeto utiliza módulos JavaScript e pode ser servido por qualquer servidor HTTP estático.

```bash
git clone https://github.com/MiguelCavalc/UmbraOnline.git
cd UmbraOnline

python3 -m http.server 8080
```

Acesse `http://localhost:8080`.

> Não abra o `index.html` diretamente pelo `file://`: os módulos JavaScript exigem uma origem HTTP.

## Configuração do Supabase

Para conectar o projeto a uma instalação própria do Supabase:

1. Crie um projeto no [Supabase](https://supabase.com/).
2. Configure autenticação por e-mail/senha.
3. Habilite autenticação anônima para permitir a entrada de jogadores.
4. Crie as tabelas usadas pelo sistema: `rooms`, `room_members`, `scenes`, `initiative`, `tokens` e `token_bundles`.
5. Configure as políticas RLS necessárias para cada tabela.
6. Habilite Realtime nas tabelas conectadas à mesa.
7. Crie um bucket público chamado `vtt-assets`.
8. Atualize `SUPABASE_URL` e `SUPABASE_KEY` em [`config.js`](config.js).

As funções RPC e permissões de banco precisam estar alinhadas às operações realizadas em [`net.js`](net.js), incluindo a entrada em salas pelo código.

## Estrutura

```text
UmbraOnline/
├── index.html   # Estrutura da interface
├── styles.css   # Tema e componentes visuais
├── app.js       # Estado, canvas e ações da mesa
├── net.js       # Autenticação, banco e Realtime
├── raycast.js   # Cálculo de visibilidade e paredes
├── demo.js      # Cena demo da Mansão Sombria
├── config.js    # Configuração do Supabase
└── README.md
```

## Licença

Consulte o proprietário do repositório para definir e publicar os termos de uso e distribuição do projeto.
