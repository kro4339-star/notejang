// Firebase 프로젝트: notejang-family (콘솔 > 프로젝트 설정 > 내 앱 > 노트장)
export const firebaseConfig = {
  apiKey: "AIzaSyB28qWgqjRiCP91f3RoWP9NtNyOAoVI0jM",
  authDomain: "notejang-family.firebaseapp.com",
  projectId: "notejang-family",
  storageBucket: "notejang-family.firebasestorage.app",
  messagingSenderId: "181490114082",
  appId: "1:181490114082:web:f24d2ee67ac7751b6a747b"
};

// 누가 들어올 수 있는지는 Firebase 보안 규칙(사용자 UID 목록)이 정해요.
// 계정은 Firebase 콘솔에서만 만들 수 있게 해 두었어요. 이메일 주소는 여기에 적지 않아요.
export const FAMILY = [];
