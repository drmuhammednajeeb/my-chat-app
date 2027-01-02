(function(root){'use strict';
function create(deps){
const setModeState=deps?.setModeState,setAuthLightState=deps?.setAuthLightState,getElement=deps?.getElement,updatePasswordStrength=deps?.updatePasswordStrength,updateResetCooldown=deps?.updateResetCooldown;
if([setModeState,setAuthLightState,getElement,updatePasswordStrength,updateResetCooldown].some(value=>typeof value!=='function'))throw new TypeError('AuthModeController requires state, auth-light, element and UI dependencies');
function setMode(mode){
setModeState(mode);
setAuthLightState('idle');
const signup=mode==='signup';
getElement('signupFields').classList.toggle('hidden',!signup);
getElement('loginTab').classList.toggle('active',!signup);
getElement('signupTab').classList.toggle('active',signup);
getElement('authTitle').textContent=signup?'أنشئ حسابك':'مرحباً بعودتك';
getElement('authSub').textContent=signup?'التسجيل متاح للأعضاء الذين لديهم دعوة ورقم عضوية رسمي فقط.':'سجّل الدخول لمتابعة محادثاتك.';
getElement('authSubmit').textContent=signup?'إنشاء الحساب':'تسجيل الدخول';
getElement('password').autocomplete=signup?'new-password':'current-password';
getElement('passwordStrength').classList.toggle('hidden',!signup);
updatePasswordStrength();
getElement('authError').classList.add('hidden');
getElement('resendSignupVerification')?.classList.add('hidden');
getElement('resetPasswordWrap').classList.toggle('hidden',signup);
updateResetCooldown();
return mode;
}
return Object.freeze({setMode});
}
root.BizmindAuthModeController=Object.freeze({create});
})(typeof window!=='undefined'?window:globalThis);
