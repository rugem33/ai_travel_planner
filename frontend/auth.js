(function(){
  // 인증 관련 API 엔드포인트 정의
  const TOKEN_ENDPOINTS = {
    signup: '/api/auth/signup',
    login: '/api/auth/login',
    logout: '/api/auth/logout',
    me: '/api/auth/me'
  }

  let currentUser = null
  let loadingSession = false

  // Traivel 전역 상태와 사용자 정보를 동기화합니다.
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

  // 헤더의 인증 영역(로그인/회원가입 또는 사용자 정보/로그아웃)을 렌더링합니다.
  function renderAuth(){
    const containers = document.querySelectorAll('.auth')
    if(!containers.length) return

    containers.forEach((container) => {
      container.innerHTML = ''

      if(loadingSession){
        const loading = document.createElement('span')
        loading.className = 'nickname'
        loading.textContent = '계정 확인 중...'
        container.append(loading)
        return
      }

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

  // 로그아웃 후 현재 페이지에 따라 적절한 페이지로 리다이렉트합니다.
  function handleRedirectAfterLogout(){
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

  async function handleLogout(event){
    if(event && typeof event.preventDefault === 'function'){
      event.preventDefault()
    }

    try {
      await fetch(TOKEN_ENDPOINTS.logout, { method: 'POST', credentials: 'include' })
    } catch(_err) {
      // 네트워크 오류는 무시합니다.
    }

    currentUser = null
    syncTraivelState(null)
    renderAuth()
    handleRedirectAfterLogout()
  }

  function setFeedback(el, message){
    if(!el) return
    el.textContent = message || ''
  }

  async function fetchCurrentUser(){
    loadingSession = true
    renderAuth()

    try {
      const response = await fetch(TOKEN_ENDPOINTS.me, { credentials: 'include' })
      if(response.ok){
        const data = await response.json()
        currentUser = data.user || null
        
        // 마이페이지: 프로필 이미지 업데이트
        const avatarImg = document.getElementById('avatarImg')
        if (avatarImg && currentUser && currentUser.profileImage) {
          avatarImg.src = currentUser.profileImage
        }

        // 마이페이지: 자기소개 텍스트 업데이트
        const introText = document.getElementById('introText')
        if (introText && currentUser && currentUser.introduction) {
          introText.value = currentUser.introduction
        }

        // 마이페이지: 사용자 기본 정보(ID, 닉네임, 이메일) 업데이트
        const infoId = document.getElementById('infoId')
        const infoNickname = document.getElementById('infoNickname')
        const infoEmail = document.getElementById('infoEmail')
        if(currentUser){
          if(infoId) infoId.textContent = currentUser.id
          if(infoNickname) infoNickname.textContent = currentUser.nickname
          if(infoEmail) infoEmail.textContent = currentUser.email
        }
      } else {
        currentUser = null
      }
    } catch(err) {
      currentUser = null
      console.warn('traivel auth: failed to fetch current user', err)
    } finally {
      loadingSession = false
      syncTraivelState(currentUser)
      renderAuth()
    }
  }

  async function requestJson(url, options){
    const response = await fetch(url, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...(options && options.headers) },
      credentials: 'include'
    })

    const data = await response.json().catch(() => ({}))
    return { response, data }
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

    form.addEventListener('submit', async (event) => {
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

      try {
        const { response, data } = await requestJson(TOKEN_ENDPOINTS.signup, {
          method: 'POST',
          body: JSON.stringify({ id, password, email, nickname })
        })

        if(!response.ok){
          setFeedback(feedback, data.message || '회원가입에 실패했습니다. 다시 시도해 주세요.')
          return
        }

        currentUser = data.user || null
        syncTraivelState(currentUser)
        renderAuth()
        alert('회원가입이 완료되었습니다.')
        window.location.href = 'index.html'
      } catch(err) {
        console.error('signup failed', err)
        setFeedback(feedback, '회원가입 중 오류가 발생했습니다. 다시 시도해 주세요.')
      }
    })
  }

  function setupLogin(){
    const form = document.querySelector('[data-auth-form="login"]')
    if(!form) return
    const idInput = form.querySelector('#login-id')
    const passwordInput = form.querySelector('#login-password')
    const feedback = form.querySelector('#login-feedback')

    form.addEventListener('submit', async (event) => {
      event.preventDefault()
      setFeedback(feedback, '')

      const id = idInput.value.trim()
      const password = passwordInput.value

      if(!id || !password){
        setFeedback(feedback, 'ID와 PASSWORD를 모두 입력해 주세요.')
        return
      }

      try {
        const { response, data } = await requestJson(TOKEN_ENDPOINTS.login, {
          method: 'POST',
          body: JSON.stringify({ id, password })
        })

        if(!response.ok){
          setFeedback(feedback, data.message || 'ID 또는 PASSWORD가 올바르지 않습니다.')
          return
        }

        currentUser = data.user || null
        syncTraivelState(currentUser)
        renderAuth()
        window.location.href = 'index.html'
      } catch(err) {
        console.error('login failed', err)
        setFeedback(feedback, '로그인 중 오류가 발생했습니다. 다시 시도해 주세요.')
      }
    })
  }

  document.addEventListener('DOMContentLoaded', () => {
    renderAuth()
    fetchCurrentUser()
    setupSignup()
    setupLogin()
  })

  window.TraivelAuth = {
    renderAuth,
    logout: handleLogout,
    getCurrentUser: () => currentUser
  }
})()
