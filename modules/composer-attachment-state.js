/* Owns the selected composer attachment and its voice-duration metadata. */
(function(root){
  "use strict";

  function create(dependencies){
    const state=dependencies?.state;
    if(!state)throw new Error("ComposerAttachmentState requires Core state");
    let file=state.attachment||null;
    let voiceDuration=Number(state.voiceDuration)||0;
    let revision=0;

    function set(nextFile,nextDuration=0){
      if(nextFile!==null&&nextFile!==undefined&&typeof nextFile!=="object"){
        throw new TypeError("Composer attachment must be a File-like object or null");
      }
      file=nextFile||null;
      voiceDuration=file?Math.max(0,Number(nextDuration)||0):0;
      revision+=1;
      state.attachment=file;
      state.voiceDuration=voiceDuration;
      return snapshot();
    }
    function clear(expectedFile){
      if(arguments.length&&file!==expectedFile)return false;
      set(null,0);
      return true;
    }
    function snapshot(){
      return Object.freeze({file,voiceDuration,revision});
    }
    function isCurrent(value){
      return !!value&&value.revision===revision&&value.file===file&&value.voiceDuration===voiceDuration;
    }
    return Object.freeze({
      getFile:()=>file,
      getVoiceDuration:()=>voiceDuration,
      set,
      clear,
      snapshot,
      isCurrent,
      clearIfCurrent(value){return isCurrent(value)?clear():false;}
    });
  }

  root.BizmindComposerAttachmentState=Object.freeze({create});
})(typeof window!=="undefined"?window:globalThis);
