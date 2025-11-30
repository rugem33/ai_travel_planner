(function(){
  const USERS_KEY = 'traivel.users.v1'
  const CURRENT_USER_KEY = 'traivel.currentUser'

  function readCurrentUser(){
    try {
      const raw = localStorage.getItem(CURRENT_USER_KEY)
      if(raw){
        const parsed = JSON.parse(raw)
        if(parsed && typeof parsed === 'object'){
          return parsed
        }
      }
    } catch(_err) {}
    return null
  }

  function readUsers(){
    try {
      const raw = localStorage.getItem(USERS_KEY)
      if(raw){
        const parsed = JSON.parse(raw)
        if(Array.isArray(parsed)){
          return parsed
        }
      }
    } catch(_err) {}
    return []
  }

  function saveUsers(users){
    try {
      localStorage.setItem(USERS_KEY, JSON.stringify(users))
    } catch(_err) {}
  }

  function setCurrentUser(user){
    try {
      if(user){
        localStorage.setItem(CURRENT_USER_KEY, JSON.stringify(user))
      } else {
        localStorage.removeItem(CURRENT_USER_KEY)
      }
    } catch(_err) {}
  }

  function syncTraivelState(user){
    if(!window.Traivel || typeof window.Traivel.getState !== 'function') return
    try {
      const state = window.Traivel.getState()
      state.user = user ? { id: user.id, nickname: user.nickname, email: user.email } : null
      window.Traivel.setState(state)
    } catch(err) {
      console.warn('traivel auth: failed to sync state', err)
    }
  }

  function renderAuth(){
    const containers = document.querySelectorAll('.auth')
    if(!containers.length) return

    const currentUser = readCurrentUser()
    syncTraivelState(currentUser)

    containers.forEach((container) => {
      container.innerHTML = ''

      if(currentUser){
        const nickname = document.createElement('span')
        nickname.className = 'nickname'
        nickname.textContent = currentUser.nickname || currentUser.id

        const mypageBtn = document.createElement('a')
        mypageBtn.className = 'btn ghost'
        mypageBtn.href = 'mypage.html'
        mypageBtn.textContent = '마이페이지'

        const logoutBtn = document.createElement('button')
        logoutBtn.className = 'btn'
        logoutBtn.type = 'button'
        logoutBtn.dataset.authAction = 'logout'
        logoutBtn.textContent = '로그아웃'
        logoutBtn.addEventListener('click', handleLogout)

        container.append(nickname, mypageBtn, logoutBtn)
      } else {
        const loginLink = document.createElement('a')
        loginLink.className = 'btn ghost'
        loginLink.href = 'login.html'
        loginLink.textContent = '로그인'

        const signupLink = document.createElement('a')
        signupLink.className = 'btn primary'
        signupLink.href = 'signup.html'
        signupLink.textContent = '회원가입'

        container.append(loginLink, signupLink)
      }
    })
  }

  function handleLogout(event){
    if(event && typeof event.preventDefault === 'function'){
      event.preventDefault()
    }

    setCurrentUser(null)
    syncTraivelState(null)
    renderAuth()

    const filename = (window.location.pathname.split('/').pop() || '').toLowerCase()
    if(filename === 'mypage.html'){
      window.location.href = 'login.html'
      return
    }

    const stayPages = new Set(['', 'index.html', 'login.html', 'signup.html'])
    if(!stayPages.has(filename)){
      window.location.href = 'index.html'
    }
  }

  function setFeedback(el, message){
    if(!el) return
    el.textContent = message || ''
  }

  function setupSignup(){
    const form = document.querySelector('[data-auth-form="signup"]')
    if(!form) return
    const idInput = form.querySelector('#signup-id')
    const passwordInput = form.querySelector('#signup-password')
    const confirmInput = form.querySelector('#signup-password-confirm')
    const emailInput = form.querySelector('#signup-email')
    const nicknameInput = form.querySelector('#signup-nickname')
    const submitBtn = form.querySelector('#signup-submit')
    const feedback = form.querySelector('#signup-feedback')
    const passwordFeedback = form.querySelector('#signup-password-feedback')

    function passwordsMatch(){
      const match = passwordInput.value && confirmInput.value && passwordInput.value === confirmInput.value
      submitBtn.disabled = !match
      confirmInput.classList.toggle('is-invalid', Boolean(confirmInput.value) && !match)
      setFeedback(passwordFeedback, match || !confirmInput.value ? '' : 'PASSWORD와 확인이 일치하지 않습니다.')
      return match
    }

    passwordInput.addEventListener('input', passwordsMatch)
    confirmInput.addEventListener('input', passwordsMatch)

    form.addEventListener('submit', (event) => {
      event.preventDefault()
      setFeedback(feedback, '')

      if(!passwordsMatch()){
        setFeedback(feedback, '비밀번호가 일치하는지 확인해 주세요.')
        return
      }

      const id = idInput.value.trim()
      const password = passwordInput.value
      const email = emailInput.value.trim()
      const nickname = nicknameInput.value.trim()

      if(!id || !password || !email || !nickname){
        setFeedback(feedback, '모든 정보를 입력해 주세요.')
        return
      }

      const users = readUsers()
      const exists = users.find((user) => user.id === id)
      if(exists){
        setFeedback(feedback, '이미 사용 중인 ID입니다. 다른 ID를 입력해 주세요.')
        return
      }

      users.push({ id, password, email, nickname })
      saveUsers(users)
      renderAuth()
      alert('회원가입이 완료되었습니다. 로그인 후 이용해 주세요.')
      window.location.href = 'login.html'
    })
  }

  function setupLogin(){
    const form = document.querySelector('[data-auth-form="login"]')
    if(!form) return
    const idInput = form.querySelector('#login-id')
    const passwordInput = form.querySelector('#login-password')
    const feedback = form.querySelector('#login-feedback')

    form.addEventListener('submit', (event) => {
      event.preventDefault()
      setFeedback(feedback, '')

      const id = idInput.value.trim()
      const password = passwordInput.value
      const users = readUsers()
      const user = users.find((entry) => entry.id === id && entry.password === password)

      if(!user){
        setFeedback(feedback, 'ID 또는 PASSWORD가 올바르지 않습니다.')
        return
      }

      const currentUser = { id: user.id, email: user.email, nickname: user.nickname }
      setCurrentUser(currentUser)
      syncTraivelState(currentUser)
      renderAuth()
      window.location.href = 'index.html'
    })
  }

  document.addEventListener('DOMContentLoaded', () => {
    renderAuth()
    setupSignup()
    setupLogin()
  })

  window.TraivelAuth = {
    renderAuth,
    logout: handleLogout,
    getCurrentUser: readCurrentUser
  }
})()
