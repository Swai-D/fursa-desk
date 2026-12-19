// Shared topbar, injected into every page so the markup lives in one place.
document.getElementById('page-topbar').innerHTML = `
<div class="navbar-header">
  <div class="d-flex">
    <div class="navbar-brand-box">
      <a href="index.html" class="logo logo-dark"><span class="logo-sm"><img src="assets/images/logo-sm.svg" alt="" height="30"></span><span class="logo-lg"><img src="assets/images/logo-sm.svg" alt="" height="24"> <span class="logo-txt">Fursa Desk</span></span></a>
      <a href="index.html" class="logo logo-light"><span class="logo-sm"><img src="assets/images/logo-sm.svg" alt="" height="30"></span><span class="logo-lg"><img src="assets/images/logo-sm.svg" alt="" height="24"> <span class="logo-txt">Fursa Desk</span></span></a>
    </div>
    <button type="button" class="btn btn-sm px-3 font-size-16 header-item" id="vertical-menu-btn" aria-label="Toggle menu"><i class="fa fa-fw fa-bars"></i></button>
    <form class="app-search d-none d-sm-block" action="search.html" method="get" role="search" id="uniSearch">
      <div class="position-relative"><input type="search" class="form-control" name="q" maxlength="100" placeholder="Search opportunities by name or organisation..." aria-label="Search opportunities" autocomplete="off" role="combobox" aria-expanded="false" aria-controls="us-box" aria-autocomplete="list"><button class="btn btn-primary" type="submit" aria-label="Search"><i class="bx bx-search-alt align-middle"></i></button><div class="us-box" id="us-box" role="listbox" aria-label="Suggestions"></div></div>
    </form>
  </div>
  <div class="d-flex align-items-center">
    <a href="search.html" class="btn header-item us-mob align-items-center" aria-label="Search"><i class="bx bx-search-alt font-size-20"></i></a>
    <a href="help.html" class="btn header-item" aria-label="Help" title="Help"><i class="bx bx-help-circle font-size-22 align-middle"></i></a>
    <div class="dropdown d-inline-block">
      <button type="button" class="btn header-item position-relative" data-bs-toggle="dropdown" aria-label="Reminders" id="bell"><i class="bx bx-bell font-size-22 align-middle"></i><span class="badge bg-danger rounded-pill fd-bell-count" id="bell-count" hidden></span></button>
      <div class="dropdown-menu dropdown-menu-end fd-bell-menu"><h6 class="dropdown-header">Deadline reminders</h6><div id="bell-list"><div class="px-3 py-2 text-muted small">Loading…</div></div></div>
    </div>
    <div class="dropdown d-inline-block">
      <button type="button" class="btn header-item bg-light-subtle border-start border-end d-flex align-items-center" data-bs-toggle="dropdown" aria-label="Account menu">
        <span class="header-profile-user rounded-circle d-inline-flex align-items-center justify-content-center bg-primary-subtle text-primary fw-semibold" id="me-initial" aria-hidden="true"></span>
        <span class="d-none d-xl-inline-block ms-2 fw-medium" id="me-name"></span><i class="mdi mdi-chevron-down d-none d-xl-inline-block ms-1"></i>
      </button>
      <div class="dropdown-menu dropdown-menu-end">
        <span class="dropdown-item-text text-muted" id="me-role"></span>
        <a class="dropdown-item" href="#" id="fd-lock"><i class="mdi mdi-lock font-size-16 align-middle me-1"></i> Lock screen</a>
        <div class="dropdown-divider"></div>
        <a class="dropdown-item" href="#" id="fd-logout"><i class="mdi mdi-logout font-size-16 align-middle me-1"></i> Sign out</a>
      </div>
    </div>
  </div>
</div>`;
document.body.setAttribute('data-sidebar-size','sm');
document.querySelectorAll('[data-year]').forEach(x=>x.textContent=new Date().getFullYear());
document.getElementById('sidebar-menu')?.addEventListener('click',e=>{
  const a=e.target.closest('a[href]'); if(!a||a.getAttribute('href')==='#')return;
  if(innerWidth<=991) document.body.classList.remove('sidebar-enable'); else document.body.setAttribute('data-sidebar-size','sm');
});
