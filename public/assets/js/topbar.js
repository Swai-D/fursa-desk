// Shared topbar, injected into every page so the markup lives in one place.
document.getElementById('page-topbar').innerHTML = `
<div class="navbar-header">
  <div class="d-flex">
    <div class="navbar-brand-box">
      <a href="index.html" class="logo logo-dark"><span class="logo-sm"><img src="assets/images/logo-sm.svg" alt="" height="30"></span><span class="logo-lg"><img src="assets/images/logo-sm.svg" alt="" height="24"> <span class="logo-txt">Fursa Desk</span></span></a>
      <a href="index.html" class="logo logo-light"><span class="logo-sm"><img src="assets/images/logo-sm.svg" alt="" height="30"></span><span class="logo-lg"><img src="assets/images/logo-sm.svg" alt="" height="24"> <span class="logo-txt">Fursa Desk</span></span></a>
    </div>
    <button type="button" class="btn btn-sm px-3 font-size-16 header-item" id="vertical-menu-btn" aria-label="Toggle menu"><i class="fa fa-fw fa-bars"></i></button>
    <form class="app-search d-none d-sm-block" onsubmit="return false">
      <div class="position-relative"><input type="search" class="form-control" placeholder="Search: coming later" aria-label="Search opportunities (coming later)" disabled><button class="btn btn-primary" type="submit" aria-label="Search" disabled><i class="bx bx-search-alt align-middle"></i></button></div>
    </form>
  </div>
  <div class="d-flex align-items-center">
    <div class="dropdown d-inline-block">
      <button type="button" class="btn header-item bg-light-subtle border-start border-end d-flex align-items-center" data-bs-toggle="dropdown" aria-label="Account menu">
        <span class="header-profile-user rounded-circle d-inline-flex align-items-center justify-content-center bg-primary-subtle text-primary fw-semibold" id="me-initial" aria-hidden="true"></span>
        <span class="d-none d-xl-inline-block ms-2 fw-medium" id="me-name"></span><i class="mdi mdi-chevron-down d-none d-xl-inline-block ms-1"></i>
      </button>
      <div class="dropdown-menu dropdown-menu-end">
        <span class="dropdown-item-text text-muted" id="me-role"></span>
        <a class="dropdown-item" href="#" id="fd-reset"><i class="mdi mdi-restore font-size-16 align-middle me-1"></i> Reset sample data</a>
        <a class="dropdown-item" href="#" id="fd-lock"><i class="mdi mdi-lock font-size-16 align-middle me-1"></i> Lock screen</a>
        <div class="dropdown-divider"></div>
        <a class="dropdown-item" href="#" id="fd-logout"><i class="mdi mdi-logout font-size-16 align-middle me-1"></i> Sign out</a>
      </div>
    </div>
  </div>
</div>`;
document.body.setAttribute('data-sidebar-size','sm');
document.getElementById('sidebar-menu')?.addEventListener('click',e=>{
  const a=e.target.closest('a[href]'); if(!a||a.getAttribute('href')==='#')return;
  if(innerWidth<=991) document.body.classList.remove('sidebar-enable'); else document.body.setAttribute('data-sidebar-size','sm');
});
