export const knownRenamedPackages = new Map([
  [
    "npm:node-sass",
    {
      replacement: "sass",
      note: "node-sass is deprecated; Dart Sass is published as sass."
    }
  ],
  [
    "npm:tslint",
    {
      replacement: "eslint",
      note: "TSLint is deprecated; use ESLint with TypeScript support."
    }
  ],
  [
    "npm:babel",
    {
      replacement: "@babel/core",
      note: "The old babel package is not the Babel compiler used by modern projects."
    }
  ],
  [
    "npm:gulp-util",
    {
      replacement: "individual gulp utility packages",
      note: "gulp-util was deprecated and split into smaller packages."
    }
  ],
  [
    "pypi:sklearn",
    {
      replacement: "scikit-learn",
      note: "Install scikit-learn; sklearn is only the import namespace."
    }
  ]
]);

export const knownImportAliases = new Map([
  ["PIL", { packageName: "pillow", note: "Install pillow, then import PIL." }],
  ["bs4", { packageName: "beautifulsoup4", note: "Install beautifulsoup4, then import bs4." }],
  ["cv2", { packageName: "opencv-python", note: "Install opencv-python or the relevant OpenCV wheel." }],
  ["dotenv", { packageName: "python-dotenv", note: "Install python-dotenv, then import dotenv." }],
  ["yaml", { packageName: "pyyaml", note: "Install PyYAML, then import yaml." }],
  ["jwt", { packageName: "pyjwt", note: "Install PyJWT, then import jwt." }],
  ["Crypto", { packageName: "pycryptodome", note: "Install pycryptodome for the Crypto namespace." }],
  ["OpenSSL", { packageName: "pyopenssl", note: "Install pyOpenSSL, then import OpenSSL." }],
  ["dateutil", { packageName: "python-dateutil", note: "Install python-dateutil, then import dateutil." }],
  ["magic", { packageName: "python-magic", note: "Install python-magic when using import magic." }]
]);
