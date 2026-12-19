import { createRouter, createWebHashHistory } from 'vue-router'

export const router = createRouter({
  history: createWebHashHistory(),
  scrollBehavior(to, _from, saved) {
    if (saved) return saved
    if (to.hash && !to.hash.startsWith('#/')) return { el: to.hash, top: 80 }
    return { top: 0 }
  },
  routes: [
    { path: '/login', name: 'login', component: () => import('@/views/LoginView.vue') },
    { path: '/join/:wid/:code', name: 'join', component: () => import('@/views/JoinView.vue') },
    // The level above worlds: home, news, worlds, campaigns, music rooms, tools, the cabinet and the service admin.
    // Every page — these and the world pages — has the same top bar (AppBar).
    {
      path: '/',
      component: () => import('@/components/layout/HubLayout.vue'),
      children: [
        { path: '', name: 'home', component: () => import('@/views/HomeView.vue') },
        { path: 'changelog', name: 'changelog', component: () => import('@/views/ChangelogView.vue') },
        { path: 'news/:id', name: 'newsPost', component: () => import('@/views/NewsPostView.vue') },
        { path: 'worlds', name: 'worlds', component: () => import('@/views/WorldsView.vue') },
        {
          path: 'account', name: 'account', component: () => import('@/views/AccountView.vue'),
          // the worlds list and join requests used to be tabs of the cabinet: old links land in «Миры»
          beforeEnter: (to) => (to.query.tab === 'worlds' || to.query.tab === 'requests' ? { name: 'worlds', query: to.query.tab === 'requests' ? { tab: 'requests' } : {} } : true),
        },
        { path: 'campaigns', name: 'campaigns', component: () => import('@/views/CampaignsView.vue') },
        // older links to a campaign: they lead to its page inside its world
        { path: 'c/:cid/:tab?', name: 'campaign', component: () => import('@/views/CampaignRedirectView.vue') },
        { path: 'cjoin/:cid/:code', name: 'campaignJoin', component: () => import('@/views/CampaignJoinView.vue') },
        { path: 'rooms', name: 'rooms', component: () => import('@/views/RoomsView.vue') },
        { path: 'r/:rid', name: 'room', component: () => import('@/views/RoomView.vue') },
        { path: 'tools', name: 'tools', component: () => import('@/views/ToolsView.vue') },
        { path: 'tools/stats', name: 'toolStats', component: () => import('@/views/ToolsStatsView.vue') },
        { path: 'tools/pf2e-npc/:wid?/:npcId?', name: 'toolPf2eNpc', component: () => import('@/views/ToolsPf2eNpcView.vue') },
        { path: 'tools/pf2e/spell/:id', name: 'toolPf2eSpell', component: () => import('@/views/ToolsPf2eSpellView.vue') },
        { path: 'tools/pf2e/item/:id', name: 'toolPf2eItem', component: () => import('@/views/ToolsPf2eItemView.vue') },
        { path: 'tools/pf2e/c/:cid', name: 'toolPf2eChar', component: () => import('@/views/ToolsPf2eCharView.vue') },
        { path: 'tools/pf2e/:tab?', name: 'toolPf2e', component: () => import('@/views/ToolsPf2eView.vue') },
        { path: 'admin/:tab?', name: 'admin', component: () => import('@/views/AdminView.vue') },
        // a user's page (from comments, character pages): the public card and what the viewer shares with them
        { path: 'u/:uid', name: 'user', component: () => import('@/views/UserView.vue') },
      ],
    },
    {
      path: '/w/:wid',
      component: () => import('@/views/WorldLayout.vue'),
      children: [
        { path: '', name: 'dashboard', component: () => import('@/views/DashboardView.vue') },
        { path: 't/:type', name: 'list', component: () => import('@/views/EntityListView.vue') },
        { path: 'e/:eid', name: 'entity', component: () => import('@/views/EntityView.vue') },
        { path: 'search', name: 'search', component: () => import('@/views/SearchView.vue') },
        { path: 'graph', name: 'graph', component: () => import('@/views/GraphView.vue') },
        { path: 'gallery', name: 'gallery', component: () => import('@/views/GalleryView.vue') },
        { path: 'campaigns', name: 'wcampaigns', component: () => import('@/views/WorldCampaignsView.vue') },
        { path: 'campaigns/:cid/:tab?', name: 'wcampaign', component: () => import('@/views/WorldCampaignView.vue') },
        { path: 'settings/:tab?', name: 'settings', component: () => import('@/views/SettingsView.vue') },
      ],
    },
    // design lab: every kind of UI under six candidate designs (not linked from anywhere — open #/design by hand)
    { path: '/design', name: 'designLab', component: () => import('@/views/DesignLabView.vue') },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
})
